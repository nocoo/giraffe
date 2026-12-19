import { afterAll, beforeAll, expect, it } from "bun:test";
import type { RepoMeta } from "../../apps/web/src/lib/repo-meta";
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
	savedRepositorySql,
	savedSnapshotSql,
	withActiveAccount,
} from "./harness";

const account = randomAccountId();
const owner = `meta-${account}`;
const repository = `${owner}/app`;
const bearer = randomBearer();
const reader = randomBearer();
const wrong = randomBearer();
let seeded = false;

const request = (
	method = "GET",
	body?: unknown,
	token = bearer,
	name = repository,
	selected = account,
	query = "",
) => machineApi(`v1/accounts/${selected}/repos/${name}/meta${query}`, token, method, body);

beforeAll(() => {
	const now = new Date().toISOString();
	seeded = true;
	rows(
		[
			insertAccountSql(account, owner, now),
			mintTokenSql(account, bearer, ["app:read", "app:write", "observations:read"], "writer", now),
			mintTokenSql(account, reader, ["app:read"], "reader", now),
			mintTokenSql(
				account,
				wrong,
				["observations:read", "agent:read", "agent:write"],
				"wrong",
				now,
			),
			savedSnapshotSql(
				account,
				"repos",
				{
					repos: [{ id: "R_app", name_with_owner: repository }],
					fetched_at: now,
					truncated: false,
				},
				now,
			),
		].join("\n"),
	);
});
afterAll(() => {
	if (seeded) rows(`DELETE FROM accounts WHERE id=${quote(account)};`);
});

it("R6 HTTP creates/patches static metadata and exposes it in repos without changing content fingerprints", async () => {
	const empty = await request();
	expect(empty.status).toBe(200);
	expect(await empty.json()).toMatchObject({
		account_id: account,
		created_at: null,
		category: null,
		field_sources: {},
	});
	const list = async () =>
		(await machineApi(`v1/accounts/${account}/repos`, bearer)).json() as Promise<{
			sourceVersion: string;
			contentVersion: string;
			data: { repos: unknown[] };
		}>;
	const before = await list();
	expect(
		(
			await request("PUT", {
				created_at: "2020-01-01T08:00:00+08:00",
				category: "app",
				exclusion_reason: "preserved",
			})
		).status,
	).toBe(200);
	const patched = await request("PUT", {
		archived_at: "2026-10-22T00:00:00Z",
		category: "docs-vault",
	});
	expect(patched.status).toBe(200);
	expect(await patched.json()).toMatchObject({
		created_at: "2020-01-01T08:00:00+08:00",
		category: "docs-vault",
		exclusion_reason: "preserved",
		field_sources: {
			created_at: "agent",
			archived_at: "agent",
			category: "agent",
			exclusion_reason: "agent",
		},
	});
	const after = await list();
	expect(after.sourceVersion).toBe(before.sourceVersion);
	expect(after.contentVersion).toBe(before.contentVersion);
	expect(after.data.repos).toEqual([
		expect.objectContaining({ meta: expect.objectContaining({ category: "docs-vault" }) }),
	]);
});

it("R6 HTTP enforces strict metadata validation, scopes, fixed-account boundaries and special-name routes", async () => {
	for (const patch of [
		{},
		{ unknown: true },
		{ created_at: null },
		{ created_at: "2026-10-22" },
		{ category: "other" },
		{ first_seen_at: "2026-10-22T00:00:00Z" },
		{ exclusion_reason: "x".repeat(201) },
	]) {
		const response = await request("PUT", patch);
		expect(response.status).toBe(400);
		expect(await response.json()).toMatchObject({ error: { code: "invalid_payload" } });
	}
	expect((await request("GET", undefined, reader)).status).toBe(200);
	expect((await request("PUT", { category: "app" }, reader)).status).toBe(403);
	expect((await request("GET", undefined, wrong)).status).toBe(403);
	expect((await request("PUT", { category: "app" }, wrong)).status).toBe(403);
	expect((await request("GET", undefined, "invalid")).status).toBe(401);
	expect((await request("GET", undefined, bearer, repository, "z".repeat(21))).status).toBe(403);
	expect((await request("GET", undefined, bearer, repository, account, "?x=1")).status).toBe(400);
	expect((await request("GET", undefined, bearer, `${owner}/missing`)).status).toBe(404);
	for (const [identity, name] of [
		["R_agent", `${owner}/agent`],
		["R_owner", "agent/app"],
	] as const) {
		rows(savedRepositorySql(account, identity, name, new Date().toISOString()));
		expect((await request("GET", undefined, bearer, name)).status).toBe(200);
		expect((await request("PUT", { category: "app" }, wrong, name)).status).toBe(403);
		expect((await request("PUT", { category: "app" }, bearer, name)).status).toBe(200);
	}
});

it("R6 HTTP browser reads current renamed metadata and GET never changes rows or upstream call counts", async () => {
	const renamed = `${owner}/renamed`;
	rows(
		`UPDATE refresh_catalog SET repo=${quote(renamed)},payload=json_set(payload,'$.name_with_owner',${quote(renamed)}) WHERE account_id=${quote(account)} AND repo_id='R_app';`,
	);
	await withActiveAccount(account, async () => {
		const stateSql = `SELECT * FROM repo_meta WHERE account_id=${quote(account)} ORDER BY identity_key; SELECT * FROM api_tokens WHERE account_id=${quote(account)} ORDER BY id;`;
		const before = rows(stateSql);
		const upstream = await githubHitCount();
		const browser = await browserApi(`repos/${renamed}/meta`);
		expect(browser.status).toBe(200);
		expect(browser.headers.get("cache-control")).toBe("private, no-store");
		expect(await browser.json()).toMatchObject({
			account_id: account,
			repo: renamed,
			repo_removed: false,
			deleted_at: null,
			category: "docs-vault",
		});
		expect((await request("GET", undefined, bearer, renamed)).status).toBe(200);
		expect(rows(stateSql)).toEqual(before);
		expect(await githubHitCount()).toBe(upstream);
		expect((await browserApi(`repos/${renamed}/meta`, "PUT", { category: "app" })).status).toBe(
			405,
		);
		expect((await request("PUT", { category: "repro" }, bearer, renamed)).status).toBe(200);
		expect(
			((await (await request("GET", undefined, bearer, renamed)).json()) as RepoMeta).category,
		).toBe("repro");
	});
});
