import { afterAll, beforeAll, expect, it } from "bun:test";
import { activityFixture, activityPr, activityRun } from "../e2e/activity-fixtures";
import {
	browserApi,
	githubHitCount,
	insertAccountSql,
	machineApi,
	mintTokenSql,
	quote,
	randomAccountId,
	randomBearer,
	localD1Rows as rows,
	savedSnapshotSql,
	withActiveAccount,
} from "./harness";

const account = randomAccountId();
const owner = `activity-${account}`;
const repository = `${owner}/hello-world`;
const bearer = randomBearer();
const wrongScope = randomBearer();
const expired = randomBearer();
const snapshot = activityFixture();
const currentId = `activity-${account}`;
const previousId = `previous-${account}`;
const pendingId = `pending-${account}`;
let seeded = false;

const request = (
	query = "",
	token: string | null = bearer,
	tag?: string,
	method = "GET",
	selectedAccount = account,
) =>
	machineApi(
		`v1/accounts/${selectedAccount}/activity${query}`,
		token,
		method,
		undefined,
		tag ? { "If-None-Match": tag } : {},
	);

beforeAll(() => {
	snapshot.account_id = account;
	snapshot.runId = currentId;
	snapshot.previousRunId = previousId;
	const repo = snapshot.repos[0];
	if (!repo) throw new Error("activity fixture missing");
	repo.repo = repository;
	const workflow = {
		...activityRun(),
		html_url: `https://github.com/${repository}/actions/runs/101`,
		actor: owner,
	};
	repo.ci_runs = [workflow];
	repo.prs.merged = [
		{
			...activityPr(),
			url: `https://github.com/${repository}/pull/81`,
			author: owner,
			merged_by: owner,
		},
	];
	repo.releases = [
		{
			id: "release-1",
			title: "v1.0.0",
			url: `https://github.com/${repository}/releases/tag/v1.0.0`,
			at: snapshot.window.until,
			createdAt: snapshot.window.until,
			closedAt: null,
			mergedAt: null,
			author: owner,
			state: "published",
		},
	];
	snapshot.totals = {
		...snapshot.totals,
		ci_runs: 1,
		merged_prs: 1,
		other_prs: 1,
		releases: 1,
		red_default_branch: [{ ...workflow, repo: repo.repo }],
	};
	const now = new Date().toISOString();
	seeded = true;
	rows(
		[
			insertAccountSql(account, owner, now),
			mintTokenSql(account, bearer, ["observations:read"], "reader", now),
			mintTokenSql(account, wrongScope, ["agent:read"], "agent", now),
			mintTokenSql(account, expired, ["observations:read"], "expired", now, {
				createdAt: "2024-12-31T00:00:00.000Z",
				expiresAt: "2025-01-01T00:00:00.000Z",
			}),
			savedSnapshotSql(
				account,
				"repos",
				{
					repos: [{ name_with_owner: repo.repo, owner_login: owner }],
					fetched_at: snapshot.fetchedAt,
					truncated: false,
				},
				snapshot.fetchedAt,
			),
		].join("\n"),
	);
});
afterAll(() => {
	if (seeded) rows(`DELETE FROM accounts WHERE id=${quote(account)};`);
});

it("R4 HTTP leaves activity unavailable without writes or upstream traffic", async () => {
	const stateSql = `SELECT * FROM api_tokens WHERE account_id=${quote(account)} ORDER BY id; SELECT * FROM refresh_snapshots WHERE account_id=${quote(account)} ORDER BY kind;`;
	const before = rows(stateSql);
	const calls = await githubHitCount();
	const response = await request();
	expect(response.status).toBe(409);
	expect(await response.json()).toMatchObject({ error: { code: "activity_unpublished" } });
	expect((await request(`?run=${previousId}`)).status).toBe(404);
	expect((await request(`?repository=${encodeURIComponent(repository)}`)).status).toBe(409);
	expect(response.headers.has("etag")).toBe(false);
	const conditional = await request("", bearer, "*");
	expect(conditional.status).toBe(409);
	expect(await conditional.json()).toMatchObject({ error: { code: "activity_unpublished" } });
	for (const [name, value] of [
		["cache-control", "private, no-store"],
		["vary", "Authorization"],
		["referrer-policy", "no-referrer"],
	] as const)
		expect(conditional.headers.get(name)).toBe(value);
	const sources = await machineApi(`v1/accounts/${account}/sources`, bearer);
	expect(sources.status).toBe(200);
	expect(
		((await sources.json()) as { sources: { resource: string }[] }).sources.some(
			(s) => s.resource === "account:activity",
		),
	).toBe(false);
	expect(await githubHitCount()).toBe(calls);
	expect(rows(stateSql)).toEqual(before);
});

it("R4 HTTP rejects incomplete runs, unknown runs, malformed selectors and unauthorized conditional requests", async () => {
	for (const [query, status] of [
		["?run=unknown", 404],
		[`?run=${pendingId}`, 404],
		[`?repository=${encodeURIComponent(`${owner}/unknown`)}`, 404],
	] as const) {
		const response = await request(query);
		expect(response.status).toBe(status);
		expect(response.headers.get("cache-control")).toBe("private, no-store");
		expect(response.headers.get("vary")).toBe("Authorization");
		expect(response.headers.get("referrer-policy")).toBe("no-referrer");
	}
	for (const query of [
		"?x=1",
		"?scope=starred",
		"?run=",
		"?repository=bad",
		"?run=latest&run=other",
		`?repository=${encodeURIComponent(repository)}&repository=${encodeURIComponent(`${owner}/other`)}`,
	]) {
		const response = await request(query, bearer, "*");
		expect(response.status, query).toBe(400);
		expect(response.headers.get("cache-control")).toBe("private, no-store");
		expect(response.headers.get("vary")).toBe("Authorization");
		expect(response.headers.get("referrer-policy")).toBe("no-referrer");
	}
	for (const [token, status] of [
		[null, 401],
		["invalid", 401],
		[expired, 401],
		[wrongScope, 403],
	] as const)
		expect((await request("", token, "*")).status).toBe(status);
	expect((await request("", bearer, "*", "GET", "z".repeat(21))).status).toBe(403);
	expect((await request("", bearer, "*", "POST")).status).toBe(405);
	expect((await request("", bearer, "*", "HEAD")).status).toBe(405);
});

it("R4 browser activity ignores legacy publications and keeps missing responses private", async () => {
	await withActiveAccount(account, async () => {
		const browser = (tag?: string, query = "run=latest") =>
			browserApi(`activity?${query}`, "GET", undefined, tag ? { "If-None-Match": tag } : {});
		const calls = await githubHitCount();
		const response = await browser();
		expect(response.status).toBe(409);
		expect(await response.json()).toMatchObject({ error: { code: "activity_unpublished" } });
		expect(response.headers.has("etag")).toBe(false);
		const conditional = await browser("*");
		expect(conditional.status).toBe(409);
		expect(await conditional.json()).toMatchObject({ error: { code: "activity_unpublished" } });
		expect(conditional.headers.get("cache-control")).toBe("private, no-store");
		expect(conditional.headers.get("vary")).toContain("Cf-Access-Jwt-Assertion");
		for (const [query, status] of [
			["unknown=1", 400],
			["run=unknown", 404],
			[`run=${pendingId}`, 404],
		] as const) {
			const error = await browser("*", query);
			expect(error.status).toBe(status);
			expect(error.headers.get("cache-control")).toBe("private, no-store");
			expect(error.headers.get("vary")).toBe("Cookie, Cf-Access-Jwt-Assertion");
			expect(error.headers.get("referrer-policy")).toBe("no-referrer");
		}
		expect(await githubHitCount()).toBe(calls);
	});
});
