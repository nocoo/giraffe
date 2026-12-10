import {
	cachedAnnualCalendar,
	contributionCalendarPage as calendarPage,
	installRefreshUpstream,
} from "../../../../../../../tests/fixtures/refresh-upstream";
import { seedAccount, sqliteFixture } from "../../../../../../../tests/fixtures/sqlite";
import type { RefreshDimension } from "../../../../lib/refresh-types";
import type { CollectionContext } from "../model";

export const now = "2026-10-29T04:00:00.000Z";

export const graphqlBodies = (fetchMock: ReturnType<typeof upstream>) =>
	fetchMock.mock.calls
		.filter(([url]) => String(url).endsWith("/graphql"))
		.map(([, init]) => String(init?.body ?? ""));

export const lastRepositoryGraphqlBody = (fetchMock: ReturnType<typeof upstream>) =>
	graphqlBodies(fetchMock)
		.filter((body) => body.includes("RefreshRepository"))
		.at(-1) ?? "";

export const repo = (id = "R_1", name = "owner/project") => ({
	id,
	nameWithOwner: name,
	name: name.split("/")[1],
	url: `https://github.com/${name}`,
	owner: { login: "owner" },
	isPrivate: false,
	isFork: false,
	createdAt: "2026-10-29T02:00:00Z",
	primaryLanguage: { name: "TypeScript" },
	defaultBranchRef: {
		name: "main",
		target: { oid: "head", history: { totalCount: 20 }, day0: { totalCount: 3 } },
	},
	issues: { totalCount: 0, nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
	pullRequests: { totalCount: 0, nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
	openIssues: { totalCount: 0 },
	closedIssues: { totalCount: 0 },
	openPrs: { totalCount: 0 },
	closedPrs: { totalCount: 0 },
	mergedPrs: { totalCount: 0 },
	languages: {
		totalSize: 10,
		edges: [{ size: 10, node: { name: "TypeScript" } }],
		pageInfo: { hasNextPage: false },
	},
	repositoryTopics: { nodes: [] },
	releases: { totalCount: 0, pageInfo: { hasNextPage: false }, nodes: [] },
});

export const releases = (values: unknown[], more = false) => ({
	totalCount: values.length,
	nodes: values,
	pageInfo: { hasNextPage: more },
});

export const release = (id: string, published: string | null, created = published) => ({
	id: `RE_${id}`,
	databaseId: Number(id),
	name: `release ${id}`,
	tagName: `v${id}`,
	url: `https://github.com/owner/project/releases/${id}`,
	isDraft: false,
	isPrerelease: false,
	publishedAt: published,
	createdAt: created,
	updatedAt: published,
});

export const accountPage = (
	nodeList: unknown[] = [repo()],
	more = false,
	cursor: string | null = null,
	at = now,
) => ({
	viewer: {
		login: "owner",
		avatarUrl: "avatar",
		repositories: {
			nodes: nodeList,
			totalCount: nodeList.length,
			pageInfo: { hasNextPage: more, endCursor: cursor },
		},
		contributionsCollection: {
			restrictedContributionsCount: 0,
			contributionCalendar: cachedAnnualCalendar(at, 2),
		},
	},
	rateLimit: { remaining: 4999, resetAt: "2026-10-29T05:00:00Z" },
});

export const contributionCalendarPage = (calendar: unknown, at = now) => calendarPage(calendar, at);

export async function fixture(
	dimensions: RefreshDimension[] = ["commits", "issues", "prs", "actions", "releases", "alerts"],
) {
	const db = sqliteFixture();
	await seedAccount(db, { id: "a", login: "owner", at: now, last4: "test" });
	return {
		env: { DB: db, ENVIRONMENT: "test", GITHUB_API_BASE: "http://github.test" },
		account: { id: "a", login: "owner" },
		token: "memory-only-fake-token",
		now,
		days: [
			{ date: "2026-10-28", since: "2026-10-27T16:00:00.000Z", until: "2026-10-28T16:00:00.000Z" },
		],
		run: {
			id: "run-1",
			accountId: "a",
			params: {
				since: "2026-10-28",
				until: "2026-10-28",
				timezone: "Asia/Shanghai",
				dimensions,
				force: false,
			},
			requests: 0,
			createdAt: now,
		},
	} as CollectionContext;
}

export const upstream = (
	graphql: unknown[] = [accountPage(), { node: repo() }],
	rest: Record<string, unknown> = {},
) => installRefreshUpstream({ now, resetAt: "2026-10-29T05:00:00Z", graphql, rest });

export const item = (id: string, state = "OPEN") => ({
	id,
	number: 1,
	title: id,
	url: `https://github.com/owner/project/issues/${id}`,
	state,
	createdAt: "2026-10-28T01:00:00.000Z",
	updatedAt: "2026-10-28T02:00:00.000Z",
	closedAt: state === "CLOSED" ? "2026-10-28T03:00:00.000Z" : null,
	author: { login: "owner" },
	labels: { nodes: [] },
	comments: { totalCount: 0 },
});

export const connection = (values: unknown[], more = false, cursor: string | null = null) => ({
	nodes: values,
	pageInfo: { hasNextPage: more, endCursor: cursor },
});

export const publication = (context: CollectionContext) => sourceSnapshot(context, "factory");

export async function observation(context: CollectionContext, dimension: string) {
	return context.env.DB.prepare(
		"SELECT * FROM refresh_day_observations WHERE account_id=? AND dimension=? ORDER BY day",
	)
		.bind(context.account.id, dimension)
		.all<{ day: string; status: string; payload: string; fetched_at: string }>();
}

export async function sourceSnapshot(context: CollectionContext, kind: string) {
	const row = await context.env.DB.prepare(
		"SELECT payload FROM refresh_snapshots WHERE account_id=? AND kind=?",
	)
		.bind(context.account.id, kind)
		.first<{ payload: string }>();
	return JSON.parse(row?.payload ?? "{}");
}
