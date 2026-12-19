import type { FactoryRepo, FactorySnapshot, FactoryStreamData } from "../../../lib/factory-types";
import type { RefreshDay } from "../../../lib/refresh-types";
import { savedContentMeta } from "../content-version";
import { createDb, type Db } from "../db/d1";
import { replaceSnapshotStmts } from "../db/snapshots";
import { ApiError } from "../errors";
import { savedAnnualCalendarCoverage } from "../refresh-calendar";
import { latestSnapshotGroups, type SnapshotPage, splitPages } from "../snapshot-pages";
import {
	factoryDayMetricsZeroGuardEnabled,
	guardFactoryDayMetrics,
	resyncFactoryMetricsTotals,
} from "./factory-day-metrics";
import {
	type Catalog,
	type CollectionContext,
	type DayObservation,
	type Node,
	observationPayload,
	windowOf,
} from "./model";

const RESOURCE_PAGE_BYTES = 1_500_000;

export function applyResourceStorageLimit(
	resource: FactoryStreamData,
	dimension: string,
	retainedDays: RefreshDay[],
	current: Map<string, DayObservation>,
): FactoryStreamData {
	const retainedItems =
		dimension === "commits" || dimension === "alerts"
			? 0
			: retainedDays.reduce((total, day) => {
					const row = current.get(`${day.date}:${dimension}`);
					if (row?.status !== "complete") return total;
					const items = observationPayload(row).items;
					return total + (Array.isArray(items) ? items.length : 0);
				}, 0);
	if (retainedItems <= resource.items.length) return resource;
	const sample = JSON.stringify({ items: resource.items, coverage: resource.coverage, ranges: [] });
	const bytesPerItem =
		resource.items.length > 0
			? Math.ceil(new TextEncoder().encode(sample).length / resource.items.length)
			: 0;
	if (bytesPerItem * retainedItems <= RESOURCE_PAGE_BYTES) return resource;
	return {
		...resource,
		ranges: [],
		coverage: {
			...resource.coverage,
			status: "limited",
			reason: "storage_limit",
			completeWindows: [],
			availableWindows: [],
			inventoryComplete: false,
		},
	};
}

export const collectionDb = (context: CollectionContext) =>
	createDb(context.env.DB, undefined, 600);
export function catalog(db: Db, account: string) {
	return db
		.prepare(
			"SELECT * FROM refresh_catalog WHERE account_id=? AND active=1 ORDER BY repo COLLATE NOCASE",
		)
		.bind(account)
		.all<Catalog>();
}
export const snapshots = (
	db: Db,
	account: string,
	kind: string,
	payload: Node,
	fetchedAt: string,
) => replaceSnapshotStmts(db, account, kind, payload, fetchedAt, { defaultTruncated: false });
export async function savedAccountPublication(
	db: Db,
	account: string,
): Promise<FactorySnapshot | null> {
	const row = await db
		.prepare("SELECT payload FROM refresh_accounts WHERE account_id=?")
		.bind(account)
		.first<{ payload: string }>();
	if (!row) return null;
	try {
		return JSON.parse(row.payload) as FactorySnapshot;
	} catch {
		return null;
	}
}
export async function catalogRepository(
	db: Db,
	account: string,
	name: string,
): Promise<Catalog | null> {
	return db
		.prepare(
			"SELECT * FROM refresh_catalog WHERE account_id=? AND repo=? COLLATE NOCASE AND active=1",
		)
		.bind(account, name)
		.first<Catalog>();
}
export function dayStatements(
	db: Db,
	context: CollectionContext,
	id: string,
	rows: DayObservation[],
) {
	const encoder = new TextEncoder();
	const batches: string[] = [];
	let current: string[] = [];
	let bytes = 2;
	for (const row of rows) {
		const encoded = JSON.stringify(row);
		const size = encoder.encode(encoded).length;
		if (size + 2 > RESOURCE_PAGE_BYTES)
			throw new ApiError(500, "db_error", "day observation exceeds write capacity");
		if (bytes + size + (current.length ? 1 : 0) > RESOURCE_PAGE_BYTES) {
			batches.push(`[${current.join(",")}]`);
			current = [];
			bytes = 2;
		}
		bytes += size + (current.length ? 1 : 0);
		current.push(encoded);
	}
	if (current.length) batches.push(`[${current.join(",")}]`);
	return batches.map((batch) =>
		db
			.prepare(
				`INSERT INTO refresh_day_observations(account_id,repo_id,timezone,day,dimension,status,payload,fetched_at)
 SELECT ?,?,?,json_extract(value,'$.day'),json_extract(value,'$.dimension'),json_extract(value,'$.status'),json_extract(value,'$.payload'),json_extract(value,'$.fetched_at') FROM json_each(?) WHERE 1
 ON CONFLICT(account_id,repo_id,timezone,day,dimension) DO UPDATE SET status=excluded.status,payload=excluded.payload,fetched_at=excluded.fetched_at`,
			)
			.bind(context.account.id, id, context.run.params.timezone, batch),
	);
}
export async function resourceStatement(
	db: Db,
	context: CollectionContext,
	id: string,
	stream: string,
	payload: FactoryStreamData,
) {
	if (new TextEncoder().encode(JSON.stringify(payload)).length > RESOURCE_PAGE_BYTES) {
		const limited = {
			...payload,
			ranges: [],
			coverage: {
				...payload.coverage,
				status: "limited" as const,
				reason: "storage_limit",
				completeWindows: [],
				...(payload.coverage.availableWindows === undefined ? {} : { availableWindows: [] }),
				...(payload.coverage.inventoryComplete === undefined ? {} : { inventoryComplete: false }),
			},
		};
		const first = splitPages("resource", limited).pages[0];
		if (!first) throw new ApiError(500, "db_error", "resource page required");
		payload = {
			...limited,
			items: (JSON.parse(first.payload) as { items?: FactoryStreamData["items"] }).items ?? [],
		};
	}
	return db
		.prepare(
			"INSERT INTO refresh_resources(account_id,repo_id,stream,payload,content_meta) VALUES(?,?,?,?,?) ON CONFLICT(account_id,repo_id,stream) DO UPDATE SET payload=excluded.payload,content_meta=excluded.content_meta",
		)
		.bind(
			context.account.id,
			id,
			stream,
			JSON.stringify(payload),
			await savedContentMeta(`factory:${id}:${stream}`, payload as unknown as Node),
		);
}

export function shouldReplacePublishedFactorySnapshot(
	prior: FactorySnapshot | null,
	next: FactorySnapshot,
): boolean {
	if (!prior) return true;
	if (next.status === "complete") return true;
	if (prior.status === "partial") return true;
	const priorIds = new Set((prior.repos ?? []).map((repo) => repo.id));
	const nextIds = new Set((next.repos ?? []).map((repo) => repo.id));
	if (priorIds.size !== nextIds.size || [...nextIds].some((id) => !priorIds.has(id))) return true;
	return false;
}

export async function publish(
	db: Db,
	context: CollectionContext,
	pending: D1PreparedStatement[] = [],
	options: { updateFactorySnapshot?: boolean } = {},
) {
	const updateFactorySnapshot = options.updateFactorySnapshot !== false;
	const id = context.account.id;
	if (!updateFactorySnapshot) {
		const [saved] = (
			await db.batch([
				...pending,
				db.prepare("SELECT payload FROM refresh_accounts WHERE account_id=?").bind(id),
			])
		).slice(-1) as [D1Result<{ payload: string }>];
		if (!saved?.results[0]) throw new ApiError(500, "db_error", "Account observation required");
		return;
	}
	const [priorFactoryResult, saved, sourceRows, catalogRows] = (
		await db.batch([
			...pending,
			db
				.prepare("SELECT payload FROM refresh_snapshots WHERE account_id=? AND kind='factory'")
				.bind(id),
			db.prepare("SELECT payload FROM refresh_accounts WHERE account_id=?").bind(id),
			db
				.prepare(
					"SELECT s.kind,s.payload,s.content_meta FROM refresh_snapshots s JOIN refresh_catalog c ON c.account_id=s.account_id AND c.repo_id=json_extract(s.payload,'$.repo_id') AND c.active=1 WHERE s.account_id=? AND s.kind LIKE 'repo:%'",
				)
				.bind(id),
			db
				.prepare(
					"SELECT c.repo,p.payload AS publication FROM refresh_catalog c LEFT JOIN refresh_repository_publications p ON p.account_id=c.account_id AND p.repo_id=c.repo_id WHERE c.account_id=? AND c.active=1 ORDER BY c.repo COLLATE NOCASE",
				)
				.bind(id),
		])
	).slice(-4) as [
		D1Result<{ payload: string }>,
		D1Result<{ payload: string }>,
		D1Result<SnapshotPage>,
		D1Result<{ repo: string; publication: string | null }>,
	];
	const priorFactoryRow = priorFactoryResult.results[0];
	const priorFactory = priorFactoryRow
		? (JSON.parse(priorFactoryRow.payload) as FactorySnapshot)
		: null;
	const row = saved.results[0];
	if (!row) throw new ApiError(500, "db_error", "Account observation required");
	const account = JSON.parse(row.payload) as FactorySnapshot;
	const retainedContribution =
		account.contribution ??
		(priorFactory?.contribution?.days?.length ? priorFactory.contribution : null);
	const retainedContributionObservation =
		account.contributionObservation ??
		(retainedContribution ? priorFactory?.contributionObservation : null);
	const retainedContributionStatus = (() => {
		if (account.contributionStatus === "complete") return "complete";
		const days = account.contribution?.days ?? [];
		if (!days.length) return account.contributionStatus ?? "unavailable";
		const coverage = savedAnnualCalendarCoverage(account);
		if (account.contribution?.partial) return "partial";
		return coverage.complete ? "complete" : "partial";
	})();
	const inventory = catalogRows.results;
	const priorRepoByName = new Map(
		(priorFactory?.repos ?? [])
			.filter((entry): entry is FactoryRepo => typeof entry?.name === "string")
			.map((repo) => [repo.name.toLowerCase(), repo]),
	);
	const guardEnabled = factoryDayMetricsZeroGuardEnabled(context.env);
	const repos = inventory.flatMap((entry) => {
		if (entry.publication === null) return [];
		let repo = JSON.parse(entry.publication) as FactoryRepo;
		if (guardEnabled) {
			const priorRepo = priorRepoByName.get(entry.repo.toLowerCase());
			if (priorRepo?.metrics?.days) {
				const { days, warnings } = guardFactoryDayMetrics(
					priorRepo.metrics.days,
					repo.metrics.days,
					entry.repo,
				);
				if (warnings.length) {
					repo = { ...repo, metrics: { ...repo.metrics, days } };
					resyncFactoryMetricsTotals(repo.metrics);
					for (const warning of warnings) context.onMetricGuard?.(warning);
				}
			}
		}
		return [repo];
	});
	const snapshot: FactorySnapshot = {
		...account,
		contribution: retainedContribution,
		contributionStatus: retainedContributionStatus,
		...(retainedContributionObservation
			? { contributionObservation: retainedContributionObservation }
			: {}),
		window: windowOf(context),
		runId: context.run.id,
		repos,
		fetched_at: context.now,
		publication: {
			mixed: repos.some((repo) => repo.observation?.version !== context.run.id),
			runId: context.run.id,
			publishedAt: context.now,
		},
		status:
			repos.length > 0 &&
			account.inventory.complete &&
			retainedContributionStatus === "complete" &&
			repos.every((repo) =>
				Object.entries(repo.coverage).every(
					([stream, coverage]) =>
						stream === "dependencies" ||
						(coverage.status === "complete" && coverage.inventoryComplete !== false),
				),
			)
				? "complete"
				: "partial",
	};
	if (!shouldReplacePublishedFactorySnapshot(priorFactory, snapshot)) return;
	const groups = latestSnapshotGroups(sourceRows.results);
	const aggregates: D1PreparedStatement[] = [];
	for (const [logical, suffix, key] of [
		["issues", "issues", "issues"],
		["prs", "prs", "pull_requests"],
		["alerts", "security", "items"],
	] as const) {
		const items: unknown[] = [];
		const times: Record<string, string | null> = {};
		let truncated = false;
		for (const repo of inventory) {
			const source = groups.get(`repo:${repo.repo}:${suffix}`.toLowerCase())?.data;
			const at =
				typeof source?.fetched_at === "string" && source.unavailable !== true
					? source.fetched_at
					: null;
			times[repo.repo] = at;
			truncated ||= at === null || source?.truncated === true;
			if (Array.isArray(source?.[key])) items.push(...source[key]);
		}
		const fetchedAt =
			Object.values(times)
				.filter((value): value is string => value !== null)
				.sort()
				.at(-1) ?? (inventory.length ? "" : context.now);
		aggregates.push(
			...(await snapshots(
				db,
				context.account.id,
				logical,
				{
					[key]: items,
					repository_fetched_at: times,
					truncated,
					unavailable:
						inventory.length > 0 && Object.values(times).every((value) => value === null),
				},
				fetchedAt,
			)),
		);
	}
	await db.batch([
		...aggregates,
		...(await snapshots(
			db,
			context.account.id,
			"factory",
			snapshot as unknown as Node,
			context.now,
		)),
	]);
}
