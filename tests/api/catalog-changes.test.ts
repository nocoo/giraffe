import { afterAll, beforeAll, expect, it } from "bun:test";
import {
	githubHitCount,
	insertAccountSql,
	machineApi,
	mintTokenSql,
	quote,
	randomAccountId,
	randomBearer,
	localD1Rows as rows,
	savedSnapshotSql,
} from "./harness";

const account = randomAccountId();
const owner = `catalog-${account}`;
const bearer = randomBearer();
const wrongScope = randomBearer();
const floor = "2026-10-20T00:00:00.000Z";
const until = "2026-10-22T00:00:00.000Z";
let seeded = false;

const request = (
	resource = `catalog/changes?since=${floor}`,
	token: string | null = bearer,
	method = "GET",
	tag?: string,
	selectedAccount = account,
) =>
	machineApi(
		`v1/accounts/${selectedAccount}/${resource}`,
		token,
		method,
		undefined,
		tag ? { "If-None-Match": tag } : {},
	);

const repoRow = (name: string, archived = false) => ({
	name_with_owner: `${owner}/${name}`,
	name,
	owner_login: owner,
	description: "fixture",
	stargazer_count: 3,
	fork_count: 1,
	open_issue_count: 0,
	primary_language: "TypeScript",
	pushed_at: floor,
	visibility: "PUBLIC",
	is_private: false,
	is_archived: archived,
	is_fork: false,
	url: `https://github.com/${owner}/${name}`,
});

beforeAll(() => {
	seeded = true;
	const now = new Date().toISOString();
	rows(
		[
			insertAccountSql(account, owner, now),
			mintTokenSql(account, bearer, ["observations:read"], "reader", now),
			mintTokenSql(account, wrongScope, ["app:read"], "management", now),
			savedSnapshotSql(
				account,
				"repos",
				{ repos: [repoRow("live"), repoRow("archive", true)], fetched_at: until, truncated: false },
				until,
			),
			`INSERT INTO repo_stars(account_id,repo,starred,source,updated_at) VALUES(${quote(account)},${quote(`${owner}/live`)},1,'owner',${quote(floor)});`,
		].join("\n"),
	);
});
afterAll(() => {
	if (seeded) rows(`DELETE FROM accounts WHERE id=${quote(account)};`);
});

it("R7 HTTP never fabricates canonical history on GET", async () => {
	const saved = () =>
		rows(
			["refresh_snapshots", "refresh_catalog", "repo_stars", "api_tokens"]
				.map((table) => `SELECT * FROM ${table} WHERE account_id=${quote(account)} ORDER BY rowid;`)
				.join("\n"),
		);
	const before = saved();
	const calls = await githubHitCount();
	const response = await request(
		`catalog/changes?since=${encodeURIComponent("2026-10-22T08:00:00+08:00")}`,
	);
	expect(response.status).toBe(409);
	expect(await response.json()).toMatchObject({ error: { code: "catalog_unpublished" } });
	expect(response.headers.has("etag")).toBe(false);
	const conditional = await request(`catalog/changes?since=${until}`, bearer, "GET", "*");
	expect(conditional.status).toBe(409);
	expect(await conditional.json()).toMatchObject({ error: { code: "catalog_unpublished" } });
	expect(conditional.headers.get("cache-control")).toBe("private, no-store");
	expect(conditional.headers.get("vary")).toBe("Authorization");
	expect(await githubHitCount()).toBe(calls);
	expect(saved()).toEqual(before);
});

it("R7 HTTP uses canonical current and starred membership without merging legacy removed rows", async () => {
	const catalog = async (query: string) => {
		const response = await request(`repos${query}`);
		expect(response.status).toBe(200);
		return ((await response.json()) as { data: { repos: Record<string, unknown>[] } }).data.repos;
	};
	const current = await catalog("?scope=all");
	expect(current.map((repo) => repo.name_with_owner).sort()).toEqual([
		`${owner}/archive`,
		`${owner}/live`,
	]);
	expect(current.find((repo) => repo.name === "live")).toMatchObject({
		...repoRow("live"),
		first_seen_at: null,
		last_seen_at: until,
		removed_at: null,
		archived_changed_at: null,
		starred: true,
		star_source: "owner",
	});
	expect(
		(await catalog("?include=removed")).find((repo) => repo.name === "removed"),
	).toBeUndefined();
	expect(
		(await catalog("?scope=starred&include=removed")).map((repo) => repo.name_with_owner),
	).toEqual([`${owner}/live`]);
	expect((await catalog("?include=removed")).filter((repo) => repo.name === "live")).toHaveLength(
		1,
	);
	const sources = await request("sources");
	expect(sources.status).toBe(200);
	expect(await sources.json()).toMatchObject({
		repositories: [`${owner}/archive`, `${owner}/live`],
	});
	expect((await request(`sources?repository=${owner}%2Fremoved`)).status).toBe(404);
});

it("R7 HTTP rejects invalid history cursors and unauthorized conditions without using legacy retention", async () => {
	for (const query of [
		"",
		"?since=",
		"?since=yesterday",
		"?since=2026-10-22",
		"?since=2026-02-30T00:00:00Z",
		`?since=${floor}&since=${floor}`,
		`?since=${floor}&scope=all`,
	])
		expect((await request(`catalog/changes${query}`, bearer, "GET", "*")).status, query).toBe(400);
	for (const since of ["2026-10-19T00:00:00Z", "2026-10-23T00:00:00Z"]) {
		const missing = await request(`catalog/changes?since=${since}`);
		expect(missing.status).toBe(409);
		expect(await missing.json()).toMatchObject({ error: { code: "catalog_unpublished" } });
	}
	for (const [token, status] of [
		[null, 401],
		["invalid", 401],
		[wrongScope, 403],
	] as const)
		expect((await request(undefined, token, "GET", "*")).status).toBe(status);
	expect((await request(undefined, bearer, "GET", "*", "z".repeat(21))).status).toBe(403);
	for (const method of ["POST", "PUT", "DELETE", "HEAD"])
		expect((await request(undefined, bearer, method)).status).toBe(405);
	for (const query of ["include=all", "include=removed&include=removed", "unknown=1"])
		expect((await request(`repos?${query}`)).status).toBe(400);
	const pending = await request();
	expect(pending.status).toBe(409);
	expect(await pending.json()).toMatchObject({ error: { code: "catalog_unpublished" } });
});
