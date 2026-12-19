import { vi } from "bun:test";
import {
	contributionCalendarChunkWindows,
	contributionWindow,
} from "../../apps/web/src/server/lib/refresh-calendar";
import { object } from "../../apps/web/src/server/lib/refresh-collection/model";
import { annualContributionCalendar } from "./contribution-calendar";

const calendarCache = new Map<string, ReturnType<typeof annualContributionCalendar>["calendar"]>();
export function cachedAnnualCalendar(at: string, count = 2) {
	const key = `${at}\0${count}`;
	let cal = calendarCache.get(key);
	if (!cal) {
		cal = annualContributionCalendar(at, count).calendar;
		calendarCache.set(key, cal);
	}
	return cal;
}

const viewerOf = (entry: unknown) =>
	entry && typeof entry === "object" && "viewer" in entry
		? object((entry as Record<string, unknown>).viewer)
		: null;

const isAccountFixture = (entry: unknown): boolean => {
	if (entry instanceof Error) return true;
	if (entry instanceof Response) return false;
	const viewer = viewerOf(entry);
	if (!viewer) return false;
	const repositories = object(viewer.repositories);
	return Array.isArray(repositories.nodes) || repositories.totalCount !== undefined;
};

const isRepositoryFixture = async (entry: unknown): Promise<boolean> => {
	if (entry instanceof Error) return true;
	if (entry && typeof entry === "object" && "node" in entry) return true;
	if (entry instanceof Response) {
		const payload = (await entry
			.clone()
			.json()
			.catch(() => null)) as {
			data?: { node?: unknown };
			errors?: { path?: unknown[] }[];
		} | null;
		if (payload?.data?.node || payload?.errors?.some((e) => e.path?.[0] === "node")) return true;
	}
	return false;
};

const isCalendarFixture = async (entry: unknown): Promise<boolean> => {
	const viewer = viewerOf(entry);
	if (viewer) {
		if (isAccountFixture(entry)) return false;
		return (
			object(viewer.contributionsCollection).contributionCalendar !== undefined ||
			Object.keys(viewer).length <= 1
		);
	}
	if (entry instanceof Response) {
		const payload = (await entry
			.clone()
			.json()
			.catch(() => null)) as {
			data?: { node?: unknown; viewer?: { contributionsCollection?: unknown } };
			errors?: { path?: unknown[] }[];
		} | null;
		if (payload?.data?.node || payload?.errors?.some((e) => e.path?.[0] === "node")) return false;
		if (
			payload?.data?.viewer?.contributionsCollection ||
			payload?.errors?.some(
				(e) =>
					e.path?.includes("contributionsCollection") || e.path?.includes("contributionCalendar"),
			) ||
			(payload?.data === null && Boolean(payload?.errors?.length))
		) {
			return true;
		}
	}
	return false;
};

async function takeQueueEntry(
	queue: unknown[],
	match: (entry: unknown) => boolean | Promise<boolean>,
): Promise<unknown | undefined> {
	for (let i = 0; i < queue.length; i += 1) {
		if (await match(queue[i])) return queue.splice(i, 1)[0];
	}
	return undefined;
}

export const accountCalendarGraphqlRequests = (at: string, catalogPages = 1) =>
	catalogPages + contributionCalendarChunkWindows(contributionWindow(at), "Asia/Shanghai").length;

export function contributionCalendarPage(calendar: unknown, at: string) {
	return {
		viewer: {
			contributionsCollection: {
				restrictedContributionsCount: 0,
				contributionCalendar: calendar,
			},
		},
		rateLimit: { remaining: 4999, resetAt: at },
	};
}

export const calendarGraphqlFailure = () =>
	Response.json({
		data: null,
		errors: [
			{
				type: "FORBIDDEN",
				path: ["viewer", "contributionsCollection", "contributionCalendar"],
				message: "denied",
			},
		],
	});

export const calendarGraphqlFailures = (
	at: string,
	count = contributionCalendarChunkWindows(contributionWindow(at), "Asia/Shanghai").length + 1,
) => Array.from({ length: count }, () => calendarGraphqlFailure());

type RefreshUpstreamOptions = {
	now: string;
	resetAt?: string;
	graphql?: unknown[];
	rest?: Record<string, unknown>;
};

const emptyPage = { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } };

export function installRefreshUpstream({
	now,
	resetAt = now,
	graphql = [],
	rest = {},
}: RefreshUpstreamOptions) {
	const queue = [...graphql];
	let pinnedContribution: unknown | undefined;
	const withRate = (data: unknown) =>
		data && typeof data === "object" && "node" in data && !("rateLimit" in data)
			? { ...(data as Record<string, unknown>), rateLimit: { remaining: 4999, resetAt } }
			: data;
	const withViewerRate = (entry: Record<string, unknown>) =>
		"rateLimit" in entry ? entry : { ...entry, rateLimit: { remaining: 4999, resetAt } };
	const respondGraphql = (data: unknown) => {
		if (data instanceof Error) throw data;
		if (data instanceof Response) return data.clone();
		return Response.json({ data: withRate(data) });
	};
	const lastRepoNode = () =>
		[...graphql].reverse().find((entry) => entry && typeof entry === "object" && "node" in entry);

	const mockFetch = vi.fn(async (input: string, init?: RequestInit) => {
		if (input.endsWith("/graphql")) {
			const body = typeof init?.body === "string" ? init.body : "";
			if (body.includes("query RefreshContributionCalendar")) {
				if (
					pinnedContribution &&
					typeof pinnedContribution === "object" &&
					"viewer" in pinnedContribution
				) {
					return Response.json({
						data: withViewerRate(pinnedContribution as Record<string, unknown>),
					});
				}
				const chunk = await takeQueueEntry(queue, isCalendarFixture);
				if (chunk instanceof Response) return chunk.clone();
				if (chunk && typeof chunk === "object" && "viewer" in chunk) {
					pinnedContribution = chunk;
					return Response.json({ data: withViewerRate(chunk as Record<string, unknown>) });
				}
				return Response.json({
					data: contributionCalendarPage(cachedAnnualCalendar(now, 2), resetAt),
				});
			}
			if (body.includes("query RefreshRepository")) {
				return respondGraphql(
					(await takeQueueEntry(queue, isRepositoryFixture)) ??
						(queue.length > 0 ? queue.shift() : lastRepoNode()),
				);
			}
			if (body.includes("query RefreshItems")) {
				const queued =
					(await takeQueueEntry(queue, isRepositoryFixture)) ??
					(queue.length > 0 ? queue.shift() : undefined);
				if (queued !== undefined) return respondGraphql(queued);
				return respondGraphql({
					node: body.includes("pullRequests") ? { pullRequests: emptyPage } : { issues: emptyPage },
				});
			}
			return respondGraphql(
				(await takeQueueEntry(queue, isAccountFixture)) ??
					(queue.length > 0 ? queue.shift() : graphql.at(-1)),
			);
		}
		for (const [suffix, data] of Object.entries(rest)) {
			if (input.includes(suffix))
				return data instanceof Response ? data.clone() : Response.json(data);
		}
		if (input.includes("/actions/runs"))
			return Response.json({ total_count: 0, workflow_runs: [] });
		return Response.json([]);
	});
	vi.stubGlobal("fetch", mockFetch);
	return mockFetch;
}
