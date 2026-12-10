import type {
	FactoryCoverage,
	FactoryDay,
	FactoryEvent,
	FactoryMetrics,
	FactoryRepo,
	FactoryStreamName,
} from "../../../lib/factory-types";
import type {
	RefreshActionsObservationAudit,
	RefreshDay,
	RefreshFailureDetail,
	RefreshMetricGuardEvent,
	RefreshRun,
} from "../../../lib/refresh-types";
import type { Env } from "../../env";
import type { AccountRow } from "../db/accounts";
import { ApiError } from "../errors";

export type RequestBreakdown = { graphql: number; rest: number };
export type CollectionContext = {
	env: Env;
	account: AccountRow;
	token: string;
	run: RefreshRun;
	days: RefreshDay[];
	now: string;
	onRequests?: (count: number, breakdown: RequestBreakdown) => void;
	onFailures?: (failures: RefreshFailureDetail[]) => void;
	onMetricGuard?: (event: RefreshMetricGuardEvent) => void;
	/** When false, persist pending writes but skip factory/aggregate publication head. */
	publishFactorySnapshot?: boolean;
};
export type CollectionResult = {
	requests: number;
	requestBreakdown: RequestBreakdown;
	partial: boolean;
	reasons: string[];
	actionsObservationAudit?: RefreshActionsObservationAudit;
};
export type AccountCollectionResult = CollectionResult & {
	repos: string[];
	aReused?: boolean;
	failures?: RefreshFailureDetail[];
};

export type Node = Record<string, unknown>;
export type Catalog = {
	repo_id: string;
	repo: string;
	payload: string;
	discovered_day: string;
	timezone: string;
	fetched_at: string;
};
export type DayObservation = {
	day: string;
	dimension: string;
	status: "complete" | "partial" | "unavailable";
	payload: string;
	fetched_at: string;
};
export const object = (value: unknown): Node =>
	value && typeof value === "object" && !Array.isArray(value) ? (value as Node) : {};
export const nodes = (value: unknown): Node[] => (Array.isArray(value) ? value.map(object) : []);
export const text = (value: unknown): string | null => (typeof value === "string" ? value : null);
export const count = (value: unknown): number | null =>
	typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
export const untilExclusive = (iso: string) => new Date(Date.parse(iso) - 1).toISOString();
export const toGithubSecond = (iso: string) => iso.replace(/\.\d{3}Z$/, "Z");
export const calendarDate = (value: string, timezone: string) =>
	new Intl.DateTimeFormat("en-CA", {
		timeZone: timezone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(new Date(value));
export const inDay = (value: string | null | undefined, since: string, until: string) =>
	value !== null &&
	value !== undefined &&
	Date.parse(value) >= Date.parse(since) &&
	Date.parse(value) < Date.parse(until);
export const dayItems = (items: FactoryEvent[], since: string, until: string) =>
	items.filter((item) =>
		[item.at, item.createdAt, item.closedAt, item.mergedAt].some((at) => inDay(at, since, until)),
	);

const observationPayloads = new WeakMap<DayObservation, { raw: string; value: Node }>();
export function observationPayload(row: DayObservation): Node {
	const cached = observationPayloads.get(row);
	if (cached && cached.raw === row.payload) return cached.value;
	const value = object(JSON.parse(row.payload));
	observationPayloads.set(row, { raw: row.payload, value });
	return value;
}

export const blankDay = (): FactoryDay => ({
	commits: 0,
	issueOpened: 0,
	issueClosed: 0,
	prOpened: 0,
	prMerged: 0,
	prClosed: 0,
	ciSuccess: 0,
	ciFailure: 0,
	releases: 0,
});
export const blankMetrics = (): FactoryMetrics => ({
	...blankDay(),
	ciOther: 0,
	ciPending: 0,
	agedPrs: 0,
	agedIssues: 0,
	botOpen: 0,
	botMerged: 0,
	alerts: 0,
	cycleHours: [],
	days: {},
	authors: {},
});
export function windowOf(context: CollectionContext) {
	const first = context.days[0];
	const last = context.days.at(-1);
	if (!first || !last) throw new ApiError(400, "validation_failed", "Refresh days required");
	return {
		since: first.since,
		until: untilExclusive(last.until),
		timezone: context.run.params.timezone,
	};
}
const SHANGHAI_OFFSET_MS = 8 * 3_600_000;
export function shanghaiDay(now: string) {
	const day = new Date(Date.parse(now) + SHANGHAI_OFFSET_MS).toISOString().slice(0, 10);
	const start = Date.parse(`${day}T00:00:00.000Z`) - SHANGHAI_OFFSET_MS;
	return {
		since: new Date(start).toISOString(),
		until: new Date(start + 86_400_000).toISOString(),
	};
}
export function catalogPayload(payload: string): Node | null {
	try {
		return object(JSON.parse(payload));
	} catch {
		return null;
	}
}
export const ownedBy = (owner: string | null, login: string) =>
	owner !== null && owner.toLowerCase() === login.toLowerCase();
export function newlyCreatedRepo(raw: Node, since: string, until: string): boolean {
	const createdAt = Date.parse(String(raw.createdAt));
	return (
		raw.isFork === false &&
		Number.isFinite(createdAt) &&
		createdAt >= Date.parse(since) &&
		createdAt < Date.parse(until)
	);
}
export function unavailable(source: string, reason = "not_collected"): FactoryCoverage {
	return { status: "unavailable", pages: 0, fetchedAt: null, source, reason, observed: 0 };
}
export function factoryRepo(raw: Node, context: CollectionContext): FactoryRepo {
	const branch = object(raw.defaultBranchRef);
	const target = object(branch.target);
	const languages = object(raw.languages);
	const edges = nodes(languages.edges);
	const openIssues = count(object(raw.openIssues).totalCount);
	const openPrs = count(object(raw.openPrs).totalCount);
	return {
		id: String(raw.id),
		name: String(raw.nameWithOwner),
		url: String(raw.url ?? ""),
		description: text(raw.description),
		private: raw.isPrivate === true,
		diskKiB: count(raw.diskUsage) ?? 0,
		pushedAt: text(raw.pushedAt),
		language: text(object(raw.primaryLanguage).name) ?? "",
		languages: edges.map((edge) => ({
			name: String(object(edge.node).name),
			bytes: count(edge.size) ?? 0,
		})),
		languageBytes: count(languages.totalSize) ?? 0,
		languagesComplete: object(languages.pageInfo).hasNextPage === false,
		topics: nodes(object(raw.repositoryTopics).nodes).map((topic) =>
			String(object(topic.topic).name),
		),
		branch: text(branch.name),
		head: text(target.oid),
		totalCommits: count(object(target.history).totalCount) ?? 0,
		openIssues: openIssues ?? 0,
		closedIssues: count(object(raw.closedIssues).totalCount) ?? 0,
		openPrs: openPrs ?? 0,
		closedPrs: count(object(raw.closedPrs).totalCount) ?? 0,
		mergedPrs: count(object(raw.mergedPrs).totalCount) ?? 0,
		totalReleases: count(object(raw.releases).totalCount) ?? 0,
		is_fork: raw.isFork === true,
		is_archived: raw.isArchived === true,
		metadataAt: context.now,
		stockObservedAt: {
			issues: openIssues === null ? null : context.now,
			prs: openPrs === null ? null : context.now,
		},
		coverage: Object.fromEntries(
			["commits", "issues", "prs", "actions", "releases", "alerts", "dependencies"].map(
				(stream) => [
					stream,
					unavailable(
						stream,
						stream === "dependencies" ? "dependency_analysis_unavailable" : "not_collected",
					),
				],
			),
		) as Record<FactoryStreamName, FactoryCoverage>,
		metrics: blankMetrics(),
		dependencies: [],
	};
}
export function event(raw: Node): FactoryEvent {
	return {
		id: String(raw.id),
		title: String(raw.title ?? ""),
		url: String(raw.url ?? ""),
		at: text(raw.createdAt),
		createdAt: text(raw.createdAt),
		updatedAt: text(raw.updatedAt),
		closedAt: text(raw.closedAt),
		mergedAt: text(raw.mergedAt),
		author: text(object(raw.author).login),
		state: raw.mergedAt ? "merged" : String(raw.state ?? "").toLowerCase(),
		draft: raw.isDraft === true,
	};
}
