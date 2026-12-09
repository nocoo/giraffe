import { z } from "zod";
import type {
	ActivityContributions,
	ActivityCoverage,
	ActivitySnapshot,
} from "../../lib/activity-types";
import type { FactorySnapshot, FactoryStreamData } from "../../lib/factory-types";
import {
	type ActivityInputs,
	projectActivityRepo,
	readActivityTotals,
	unknownActivity,
} from "./activity-projection";
import type { Db } from "./db/d1";
import { ApiError } from "./errors";
import { calendarDayBounds } from "./refresh-params";
import { normalizePublication } from "./saved-read";
import { assembleSnapshotGroups, latestSnapshotGroups, type SnapshotPage } from "./snapshot-pages";

const querySchema = z
	.object({
		run: z
			.string()
			.regex(/^[A-Za-z0-9_-]{1,80}$/)
			.optional(),
		repository: z
			.string()
			.regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/)
			.max(200)
			.optional(),
	})
	.strict();

const emptyContributionTypes = () => ({
	commits: null,
	issues: null,
	pullRequests: null,
	pullRequestReviews: null,
	restricted: null,
	repositories: null,
});

export const activityPublicationSql =
	"SELECT kind,payload,content_meta FROM refresh_snapshots WHERE account_id=? AND kind IN ('factory','factory#2')";

export function activityPublication(rows: SnapshotPage[]): FactorySnapshot | null {
	const snapshot = assembleSnapshotGroups(rows).get("factory");
	return snapshot ? normalizePublication(snapshot as unknown as FactorySnapshot) : null;
}

export function activityContributionsCoverage(publication: FactorySnapshot): ActivityCoverage {
	if (!publication.contribution?.days?.length)
		return unknownActivity("native_calendar_has_no_activity_attribution");
	const status = publication.contributionStatus;
	if (status === "complete") return { status: "complete", truncated: false, reason: null };
	if (status === "partial")
		return { status: "partial", truncated: false, reason: "contribution_calendar_partial" };
	return { status: "unavailable", truncated: false, reason: "contribution_calendar_unavailable" };
}

export function projectActivityContributions(
	publication: FactorySnapshot,
): ActivityContributions | null {
	const contribution = publication.contribution;
	if (!contribution?.days?.length) return null;
	const summary = activityContributionsCoverage(publication);
	const dayCoverage = (
		day: NonNullable<FactorySnapshot["contribution"]>["days"][number],
	): ActivityCoverage => {
		if (day.breakdown === "complete") return { status: "complete", truncated: false, reason: null };
		if (day.partial)
			return { status: "partial", truncated: false, reason: "contribution_day_partial" };
		return summary;
	};
	return {
		timezone: "Asia/Shanghai",
		days: contribution.days.map((day) => {
			const bounds = calendarDayBounds(day.date, "Asia/Shanghai");
			return {
				date: day.date,
				since: bounds.since,
				until: bounds.until,
				partial: day.partial ?? contribution.partial ?? false,
				count: day.count,
				types: day.types ?? emptyContributionTypes(),
				coverage: dayCoverage(day),
				nativeCalendar: {
					timezone: "github",
					total: contribution.total ?? null,
					days: [{ date: day.date, count: day.count }],
				},
			};
		}),
	};
}

export function activityCoverageSummary(publication: FactorySnapshot, truncated: boolean) {
	return {
		repos: {
			status: publication.inventory.complete ? ("complete" as const) : ("partial" as const),
			truncated: publication.truncated === true,
			reason: publication.inventory.complete ? null : "catalog_incomplete",
		},
		run: {
			status: "partial" as const,
			truncated,
			reason: "owner_commit_attribution_unavailable",
		},
		contributions: activityContributionsCoverage(publication),
	};
}

export async function resolveFactoryRunReference(db: Db, account: string, reference: string) {
	if (reference === "latest") return reference;
	const rows = await db
		.prepare(
			"SELECT id FROM refresh_runs WHERE account_id=? AND (id=? OR (length(?)<36 AND substr(id,1,length(?))=?)) ORDER BY created_at DESC,id DESC",
		)
		.bind(account, reference, reference, reference, reference)
		.all<{ id: string }>();
	if (!rows.results.length) throw new ApiError(404, "not_found", "Unknown activity run");
	if (rows.results.length > 1)
		throw new ApiError(400, "validation_failed", "Ambiguous run reference");
	const match = rows.results[0];
	if (!match) throw new ApiError(404, "not_found", "Unknown activity run");
	return match.id;
}

export async function readActivity(
	db: Db,
	account: string,
	query: Record<string, string[]>,
): Promise<ActivitySnapshot & ReturnType<typeof readActivityTotals>> {
	if (Object.values(query).some((values) => values.length !== 1))
		throw new ApiError(400, "validation_failed", "Duplicate activity filter");
	const parsed = querySchema.safeParse(
		Object.fromEntries(Object.entries(query).map(([key, values]) => [key, values[0]])),
	);
	if (!parsed.success) throw new ApiError(400, "validation_failed", "Invalid activity filters");
	const reference = await resolveFactoryRunReference(db, account, parsed.data.run ?? "latest");
	const [catalog, resources, pages, rawItems, publications] = await db.batch<{
		repo_id: string;
		repo: string;
		stream: string;
		item_id: string;
		payload: string;
		kind: string;
		content_meta?: string | null;
	}>([
		db
			.prepare(
				"SELECT c.repo_id,c.repo FROM refresh_catalog c JOIN accounts a ON a.id=c.account_id WHERE c.account_id=? AND c.active=1 AND substr(c.repo,1,instr(c.repo,'/')-1)=a.login COLLATE NOCASE ORDER BY c.repo COLLATE NOCASE",
			)
			.bind(account),
		db
			.prepare(
				"SELECT r.repo_id,r.stream,r.payload FROM refresh_resources r JOIN refresh_catalog c ON c.account_id=r.account_id AND c.repo_id=r.repo_id WHERE r.account_id=? AND c.active=1 AND r.stream IN ('issues','prs','actions','releases')",
			)
			.bind(account),
		db
			.prepare(
				"SELECT s.kind,s.payload FROM refresh_snapshots s JOIN refresh_catalog c ON c.account_id=s.account_id AND c.repo_id=json_extract(s.payload,'$.repo_id') WHERE s.account_id=? AND c.active=1 AND (s.kind LIKE '%:actions' OR s.kind LIKE '%:actions#2') AND substr(s.kind,6,length(c.repo))=c.repo COLLATE NOCASE",
			)
			.bind(account),
		db
			.prepare(
				"SELECT i.repo_id,i.stream,i.item_id,i.payload FROM refresh_items i JOIN refresh_catalog c ON c.account_id=i.account_id AND c.repo_id=i.repo_id WHERE i.account_id=? AND c.active=1",
			)
			.bind(account),
		db.prepare(activityPublicationSql).bind(account),
	]);
	if (!catalog || !resources || !pages || !rawItems || !publications)
		throw new ApiError(500, "db_error", "Incomplete activity inputs");
	if (
		parsed.data.repository &&
		!catalog.results.some((row) => row.repo.toLowerCase() === parsed.data.repository?.toLowerCase())
	)
		throw new ApiError(404, "not_found", "Repository outside current refresh catalog");
	const publication = activityPublication(publications.results);
	if (!publication || (reference !== "latest" && reference !== publication.runId))
		throw new ApiError(
			409,
			"activity_unpublished",
			"No activity observations for this refresh publication",
		);
	const window = { ...publication.window, gap: true, first: true };
	const snapshots = latestSnapshotGroups(pages.results as SnapshotPage[]);
	const pubReposById = new Map(publication.repos.map((repo) => [repo.id, repo]));
	const resourcesByRepo = new Map<string, typeof resources.results>();
	for (const row of resources.results) {
		const list = resourcesByRepo.get(row.repo_id);
		if (list) list.push(row);
		else resourcesByRepo.set(row.repo_id, [row]);
	}
	const rawByKey = new Map<string, Map<string, Record<string, unknown>>>();
	for (const item of rawItems.results) {
		const key = `${item.repo_id}\0${item.stream}`;
		let map = rawByKey.get(key);
		if (!map) {
			map = new Map();
			rawByKey.set(key, map);
		}
		map.set(item.item_id, JSON.parse(item.payload) as Record<string, unknown>);
	}
	const members = catalog.results.filter(
		(row) =>
			!parsed.data.repository || row.repo.toLowerCase() === parsed.data.repository.toLowerCase(),
	);
	const repos = members.map((member) => {
		const actionSnapshot = snapshots.get(`repo:${member.repo}:actions`.toLowerCase())?.data;
		const inputs: ActivityInputs = new Map(
			(resourcesByRepo.get(member.repo_id) ?? []).map((row) => [
				row.stream,
				{
					data: JSON.parse(row.payload) as FactoryStreamData,
					raw: rawByKey.get(`${member.repo_id}\0${row.stream}`) ?? new Map(),
					snapshot: actionSnapshot,
				},
			]),
		);
		return projectActivityRepo(member.repo, pubReposById.get(member.repo_id), inputs, window);
	});
	const membership = members.map((member) => member.repo);
	const truncated =
		publication.truncated === true ||
		repos.some((repo) => Object.values(repo.coverage).some((coverage) => coverage.truncated));
	return {
		account_id: account,
		runId: publication.runId,
		previousRunId: null,
		fetchedAt: publication.publication?.publishedAt ?? publication.fetched_at,
		window,
		membership,
		repos,
		contributions: projectActivityContributions(publication),
		coverage: activityCoverageSummary(publication, truncated),
		truncated,
		...readActivityTotals(repos, membership, publication.inventory.complete !== true),
	};
}
