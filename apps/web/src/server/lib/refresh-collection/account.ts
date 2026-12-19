import type { FactorySnapshot } from "../../../lib/factory-types";
import type { RefreshFailureDetail } from "../../../lib/refresh-types";
import { ApiError } from "../errors";
import { type GithubClient, MAX_FETCHES, TruncatedError } from "../github-client";
import { mapRepos } from "../github-map";
import {
	annualCalendarCoverage,
	contributionCalendarChunkWindows,
	contributionFailureCode,
	contributionStatusFromMaterializedCalendar,
	contributionWindow,
	dedupeChunkContributionDays,
	materializeContributionDays,
	mergeChunkedContributionDays,
	type RefreshCalendarWindow,
} from "../refresh-calendar";
import { publishedFactory } from "../saved-read";
import {
	type AccountCollectionResult,
	type CollectionContext,
	calendarDate,
	catalogPayload,
	count,
	type Node,
	newlyCreatedRepo,
	nodes,
	object,
	ownedBy,
	shanghaiDay,
	text,
	windowOf,
} from "./model";
import { accountCatalogQuery, contributionCalendarQuery } from "./queries";
import { catalog, collectionDb, publish, savedAccountPublication, snapshots } from "./store";
import { type TransportFailure, transport, transportFailure } from "./transport";

type ContributionDay = NonNullable<FactorySnapshot["contribution"]>["days"][number];
type GraphqlRequest = <Result>(
	operation: (client: GithubClient) => Promise<Result>,
	dimension?: string,
) => Promise<Result>;

export type ContributionChunkFailure = {
	code:
		| "contributions:chunk_empty"
		| "contributions:chunk_github_error"
		| "contributions:chunk_truncated";
	chunk: RefreshCalendarWindow;
	detail: TransportFailure | null;
};

const parseCalendarDays = (data: unknown) => {
	const collection = object(object(object(data).viewer).contributionsCollection);
	const calendar = object(collection.contributionCalendar);
	return {
		restricted: count(collection.restrictedContributionsCount),
		days: nodes(calendar.weeks).flatMap((week) =>
			nodes(week.contributionDays).flatMap((day) => {
				const countValue = count(day.contributionCount);
				const date = text(day.date);
				return countValue === null || !date ? [] : [{ date, count: Number(countValue) }];
			}),
		),
	};
};

export async function collectContributionCalendar(
	context: CollectionContext,
	calendarWindow: RefreshCalendarWindow,
	priorDays: Array<{ date: string; count: number }> | undefined,
	request: GraphqlRequest,
): Promise<{
	rawObserved: Array<{ date: string; count: number }>;
	materializedDays: ContributionDay[];
	partial: boolean;
	failedRanges: RefreshCalendarWindow[];
	restricted: number | null;
	retainPrior: boolean;
	chunkFailures: ContributionChunkFailure[];
}> {
	const timezone = context.run.params.timezone;
	const chunks = contributionCalendarChunkWindows(calendarWindow, timezone);
	const fetched: Array<{ date: string; count: number; chunkIndex: number }> = [];
	const failedRanges: RefreshCalendarWindow[] = [];
	const chunkFailures: ContributionChunkFailure[] = [];
	let restricted: number | null = null;
	for (const [chunkIndex, chunk] of chunks.entries()) {
		try {
			const data = await request(
				(github) =>
					github.githubGraphql(context.token, contributionCalendarQuery, {
						since: chunk.since,
						until: chunk.until,
					}),
				"contributions",
			);
			const parsed = parseCalendarDays(data);
			restricted = parsed.restricted ?? restricted;
			if (!parsed.days.length) {
				failedRanges.push(chunk);
				chunkFailures.push({ code: "contributions:chunk_empty", chunk, detail: null });
				continue;
			}
			for (const day of parsed.days) fetched.push({ ...day, chunkIndex });
		} catch (error) {
			const code =
				error instanceof TruncatedError
					? "contributions:chunk_truncated"
					: error instanceof ApiError && error.code === "github_error"
						? "contributions:chunk_github_error"
						: null;
			if (!code) throw error;
			failedRanges.push(chunk);
			chunkFailures.push({ code, chunk, detail: transportFailure(error) });
		}
	}
	let rawObserved = dedupeChunkContributionDays(chunks, timezone, fetched);
	const empty = (retainPrior: boolean) => ({
		rawObserved: [],
		materializedDays: [],
		partial: true,
		failedRanges,
		restricted,
		retainPrior,
		chunkFailures,
	});
	const allChunksFailed = chunks.length > 0 && failedRanges.length === chunks.length;
	if (!rawObserved.length && priorDays?.length && allChunksFailed) return empty(true);
	if (!rawObserved.length) {
		try {
			const data = await request(
				(github) =>
					github.githubGraphql(context.token, contributionCalendarQuery, {
						since: calendarWindow.since,
						until: calendarWindow.until,
					}),
				"contributions",
			);
			const parsed = parseCalendarDays(data);
			restricted = parsed.restricted ?? restricted;
			if (parsed.days.length) {
				rawObserved = [...new Map(parsed.days.map((day) => [day.date, day])).values()].sort(
					(left, right) => left.date.localeCompare(right.date),
				);
				return {
					rawObserved,
					materializedDays:
						materializeContributionDays(context.now, calendarWindow, rawObserved) ?? [],
					partial: true,
					failedRanges,
					restricted,
					retainPrior: false,
					chunkFailures,
				};
			}
		} catch (error) {
			if (!(
				error instanceof TruncatedError ||
				(error instanceof ApiError && error.code === "github_error")
			))
				throw error;
		}
		return empty(Boolean(priorDays?.length));
	}
	const materializedDays = failedRanges.length
		? mergeChunkedContributionDays(
				calendarWindow,
				context.now,
				priorDays,
				rawObserved,
				failedRanges,
			).days
		: (materializeContributionDays(context.now, calendarWindow, rawObserved) ?? []);
	return {
		rawObserved,
		materializedDays,
		partial: failedRanges.length > 0,
		failedRanges,
		restricted,
		retainPrior: false,
		chunkFailures,
	};
}

const contributionGraphqlPath = (path: string[]) =>
	path.join("\0").includes("contributionsCollection");

export async function collectAccount(context: CollectionContext): Promise<AccountCollectionResult> {
	const db = collectionDb(context);
	const { client, request, breakdown } = transport(context);
	const calendarWindow = contributionWindow(context.now);
	const calendarChunkCount = contributionCalendarChunkWindows(
		calendarWindow,
		context.run.params.timezone,
	).length;
	const catalogFetchBudget = Math.max(0, MAX_FETCHES - calendarChunkCount - 1);
	let after: string | null = null;
	let pages = 0;
	let complete = false;
	let restricted = false;
	let first: Node = {};
	const repositories: Node[] = [];
	const cursors = new Set<string>();
	do {
		let data: Node;
		try {
			data = await request((github) =>
				github.githubGraphql(context.token, accountCatalogQuery, { after }),
			);
		} catch (error) {
			if (
				!pages ||
				!(
					error instanceof TruncatedError ||
					(error instanceof ApiError && error.code === "github_error")
				)
			)
				throw error;
			break;
		}
		restricted ||=
			client.graphqlErrors.length > 0 &&
			client.graphqlErrors.some((error) => !contributionGraphqlPath(error.path));
		if (!pages) first = data;
		const viewer = object(data.viewer);
		if (viewer.login !== context.account.login)
			throw new ApiError(401, "github_unauthorized", "github account mismatch");
		const connection = object(viewer.repositories);
		if (!Array.isArray(connection.nodes)) break;
		const page = nodes(connection.nodes);
		if (
			page.some((repo) => !text(repo.id) || !/^[^/\s]+\/[^/\s]+$/.test(String(repo.nameWithOwner)))
		)
			break;
		repositories.push(...page);
		pages += 1;
		const info = object(connection.pageInfo);
		if (info.hasNextPage === false) {
			complete =
				!restricted &&
				(count(object(object(first.viewer).repositories).totalCount) ?? repositories.length) <=
					repositories.length;
			break;
		}
		after = text(info.endCursor);
		if (!after || cursors.has(after) || pages >= 35 || pages >= catalogFetchBudget) break;
		cursors.add(after);
	} while (after);
	const date = calendarDate(context.now, context.run.params.timezone);
	const priorAccount = await savedAccountPublication(db, context.account.id);
	const priorFactory = await publishedFactory(db, context.account.id).catch(async () => {
		const row = await db
			.prepare("SELECT payload FROM refresh_snapshots WHERE account_id=? AND kind='factory'")
			.bind(context.account.id)
			.first<{ payload: string }>();
		return row ? (JSON.parse(row.payload) as FactorySnapshot) : null;
	});
	const retainedContribution = priorAccount?.contribution?.days?.length
		? priorAccount.contribution
		: priorFactory?.contribution;
	const priorCalendarDays = retainedContribution?.days?.map((day) => ({
		date: day.date,
		count: day.count,
	}));
	const calendarFetch = await collectContributionCalendar(
		context,
		calendarWindow,
		priorCalendarDays,
		request,
	);
	const retainPriorUnchanged = calendarFetch.retainPrior && Boolean(retainedContribution);
	const rawObserved = calendarFetch.rawObserved;
	const materializedDays = calendarFetch.materializedDays;
	const summedTotal = materializedDays.reduce((sum, day) => sum + day.count, 0);
	const contributionTotal = materializedDays.length ? summedTotal : null;
	const contributionCoverage = annualCalendarCoverage({
		fetchedAt: context.now,
		window: calendarWindow,
		days: materializedDays,
		total: contributionTotal,
	});
	const contributionComplete =
		!retainPriorUnchanged &&
		contributionCoverage.complete &&
		materializedDays.length > 0 &&
		!calendarFetch.partial;
	const hasMaterializedCalendar = !retainPriorUnchanged && materializedDays.length > 0;
	const freshContribution =
		hasMaterializedCalendar && rawObserved.length > 0 && contributionTotal !== null
			? {
					days: materializedDays,
					total: Number(contributionTotal),
					restricted: calendarFetch.restricted,
					fetchedAt: context.now,
					observedAt: context.now,
					timezone: "github" as const,
					typesStatus: "partial" as const,
					partial: calendarFetch.partial,
					failedRanges: calendarFetch.failedRanges,
				}
			: null;
	const hasFreshCalendar = !calendarFetch.retainPrior && freshContribution !== null;
	const contributionRetained =
		Boolean(freshContribution) || Boolean(retainedContribution?.days?.length);
	const contributionGraphqlErrors = client.graphqlErrors.filter((error) =>
		contributionGraphqlPath(error.path),
	);
	const rawCoverage = annualCalendarCoverage({
		fetchedAt: context.now,
		window: calendarWindow,
		days: rawObserved.map((day) => ({ date: day.date, count: day.count })),
		total: contributionTotal,
	});
	const contributionDiagnostics: RefreshFailureDetail[] = [];
	for (const failure of calendarFetch.chunkFailures) {
		const detail = failure.detail;
		contributionDiagnostics.push({
			dimension: detail?.dimension ?? null,
			code: failure.code,
			httpStatus: detail?.httpStatus ?? null,
			graphqlType: detail?.graphqlType ?? null,
			graphqlPath: detail?.graphqlPath ?? null,
			graphqlMessage: detail?.graphqlMessage ?? null,
			calendarRange: failure.chunk,
		});
	}
	if (contributionGraphqlErrors.length > 0) {
		contributionDiagnostics.push(
			...contributionGraphqlErrors.map((error) => ({
				dimension: null,
				code: "contributions:graphql_error" as const,
				httpStatus: null,
				graphqlType: typeof error.type === "string" ? error.type : null,
				graphqlPath: Array.isArray(error.path) ? error.path.map(String) : null,
			})),
		);
	} else if (rawObserved.length === 0 && !retainPriorUnchanged) {
		contributionDiagnostics.push({
			dimension: null,
			code: "contributions:empty",
			httpStatus: null,
			graphqlType: null,
			graphqlPath: null,
		});
	} else if (!contributionComplete && !rawCoverage.complete && !calendarFetch.partial) {
		contributionDiagnostics.push({
			dimension: null,
			code: contributionFailureCode(rawCoverage),
			httpStatus: null,
			graphqlType: rawCoverage.reason,
			graphqlPath: null,
		});
	}
	context.onFailures?.(contributionDiagnostics);
	const rate = object(first.rateLimit);
	const snapshot: FactorySnapshot = {
		schema: 1,
		account_id: context.account.id,
		owner: context.account.login,
		runId: context.run.id,
		revision: 1,
		leaseUntil: null,
		startedAt: context.run.createdAt,
		fetched_at: context.now,
		window: windowOf(context),
		status: complete && (contributionComplete || contributionRetained) ? "complete" : "partial",
		inventory: {
			total: count(object(object(first.viewer).repositories).totalCount) ?? repositories.length,
			scanned: repositories.length,
			complete,
			after,
			pages,
			excluded: [],
		},
		repos: [],
		cursor: { repo: 0, stream: 0 },
		requests: client.count,
		rate:
			count(rate.remaining) === null
				? null
				: {
						remaining: Number(rate.remaining),
						resetAt: text(rate.resetAt),
						resource: "graphql",
						observedAt: context.now,
					},
		contribution: hasFreshCalendar ? freshContribution : (retainedContribution ?? null),
		contributionStatus: retainPriorUnchanged
			? "partial"
			: contributionStatusFromMaterializedCalendar(
					(hasFreshCalendar ? materializedDays : retainedContribution?.days) ?? [],
					hasFreshCalendar
						? contributionComplete
						: annualCalendarCoverage({
								fetchedAt: context.now,
								window: calendarWindow,
								days: retainedContribution?.days ?? [],
								total: retainedContribution?.total ?? null,
							}).complete,
					hasFreshCalendar ? calendarFetch.partial : true,
				),
		contributionObservation: contributionComplete
			? {
					version: context.run.id,
					window: calendarWindow,
					fetchedAt: context.now,
				}
			: (priorAccount?.contributionObservation ??
				priorFactory?.contributionObservation ?? {
					version: context.run.id,
					window: calendarWindow,
					fetchedAt: context.now,
				}),
	};
	const statements = [
		db
			.prepare(
				"INSERT INTO refresh_accounts(account_id,payload,fetched_at) VALUES(?,?,?) ON CONFLICT(account_id) DO UPDATE SET payload=excluded.payload,fetched_at=excluded.fetched_at",
			)
			.bind(context.account.id, JSON.stringify(snapshot), context.now),
	];
	if (complete)
		statements.push(
			db.prepare("UPDATE refresh_catalog SET active=0 WHERE account_id=?").bind(context.account.id),
		);
	statements.push(
		db
			.prepare(
				`UPDATE refresh_catalog SET active=0 WHERE account_id=? AND active=1 AND EXISTS(
 SELECT 1 FROM json_each(?) observed WHERE refresh_catalog.repo=json_extract(observed.value,'$.nameWithOwner') COLLATE NOCASE AND refresh_catalog.repo_id<>json_extract(observed.value,'$.id'))`,
			)
			.bind(context.account.id, JSON.stringify(repositories)),
		db
			.prepare(
				`INSERT INTO refresh_catalog(account_id,repo_id,repo,discovered_day,timezone,payload,fetched_at,active)
 SELECT ?,json_extract(value,'$.id'),json_extract(value,'$.nameWithOwner'),?,?,value,?,1 FROM json_each(?) WHERE 1
 ON CONFLICT(account_id,repo_id) DO UPDATE SET repo=excluded.repo,payload=excluded.payload,fetched_at=excluded.fetched_at,active=1`,
			)
			.bind(
				context.account.id,
				date,
				context.run.params.timezone,
				context.now,
				JSON.stringify(repositories),
			),
	);
	statements.push(
		db
			.prepare(
				"DELETE FROM refresh_snapshots WHERE account_id=? AND kind LIKE 'repo:%' AND NOT EXISTS(SELECT 1 FROM refresh_catalog c WHERE c.account_id=refresh_snapshots.account_id AND c.active=1 AND c.repo_id=json_extract(refresh_snapshots.payload,'$.repo_id') AND c.repo=substr(refresh_snapshots.kind,6,instr(substr(refresh_snapshots.kind,6),':')-1) COLLATE NOCASE)",
			)
			.bind(context.account.id),
	);
	const avatar = text(object(first.viewer).avatarUrl);
	if (avatar !== null)
		statements.push(
			db.prepare("UPDATE accounts SET avatar_url=? WHERE id=?").bind(avatar, context.account.id),
		);
	const mapped = repositories.map((row) => ({
		...object(mapRepos([row])[0]),
		id: row.id,
	}));
	statements.push(
		...(await snapshots(
			db,
			context.account.id,
			"repos",
			{ repos: mapped, truncated: !complete, catalog_complete: complete },
			context.now,
		)),
	);
	await publish(db, context, statements, {
		updateFactorySnapshot: context.publishFactorySnapshot !== false,
	});
	const saved = (await catalog(db, context.account.id)).results;
	const requestedRepo = context.run.params.repo;
	const contributionReasons = !contributionRetained
		? rawObserved.length === 0
			? ["contributions:empty"]
			: [contributionFailureCode(contributionCoverage)]
		: [];
	const reasons = [...(complete ? [] : ["catalog:incomplete"]), ...contributionReasons];
	if (requestedRepo) {
		const requested = saved.find((repo) => repo.repo.toLowerCase() === requestedRepo.toLowerCase());
		if (!requested)
			throw new ApiError(404, "not_found", "Repository not found in current catalogue");
		return {
			requests: client.count,
			requestBreakdown: breakdown(),
			partial: reasons.length > 0,
			reasons,
			repos: [requested.repo],
			failures: contributionDiagnostics,
		};
	}
	const day = shanghaiDay(context.now);
	const lookbackDays = context.run.params.lookbackDays;
	const candidates = await db
		.prepare(
			`SELECT c.repo,c.payload,
 EXISTS(SELECT 1 FROM repo_stars s WHERE s.account_id=c.account_id AND s.repo=c.repo COLLATE NOCASE AND s.starred=1) AS starred,
 EXISTS(SELECT 1 FROM refresh_repository_publications p WHERE p.account_id=c.account_id AND p.repo_id=c.repo_id) AS observed
 FROM refresh_catalog c WHERE c.account_id=? AND c.active=1 ORDER BY c.repo COLLATE NOCASE`,
		)
		.bind(context.account.id)
		.all<{ repo: string; payload: string; starred: number; observed: number }>();
	return {
		requests: client.count,
		requestBreakdown: breakdown(),
		partial: reasons.length > 0,
		reasons,
		repos: candidates.results
			.filter((row) => {
				if (lookbackDays !== undefined) return row.starred === 1;
				if (row.starred === 1) return true;
				const raw = catalogPayload(row.payload);
				if (!raw || !ownedBy(text(object(raw.owner).login), context.account.login)) return false;
				return !row.observed && newlyCreatedRepo(raw, day.since, day.until);
			})
			.map((row) => row.repo),
		failures: contributionDiagnostics,
	};
}
