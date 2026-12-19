import { afterAll, beforeAll, expect, it } from "bun:test";
import { factoryFixture } from "../fixtures/factory-snapshot";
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
const token = randomBearer();
const restricted = randomBearer();
const at = "2026-10-21T00:00:00.000Z";
const unknown = { mergeable: null, mergeStateStatus: null, checks: { state: null } };
const known = { mergeable: false, mergeStateStatus: "BLOCKED", checks: { state: "FAILURE" } };
const paths = ["prs", "repos/nocoo/app/prs", "factory/repos/nocoo/app/prs"];
let seeded = false;

const snapshot = (kind: string, data: object) => savedSnapshotSql(account, kind, { ...data }, at);

beforeAll(() => {
	const publication = factoryFixture();
	const repo = publication.repos[0];
	if (!repo) throw new Error("missing repository fixture");
	publication.account_id = account;
	publication.runId = `pr-${account}`;
	repo.name = "nocoo/app";
	delete repo.observation;
	const list = [
		{ number: 1, name_with_owner: repo.name },
		{ number: 2, name_with_owner: repo.name, state: "open", ...known },
		{ number: 3, name_with_owner: repo.name, state: "closed" },
		{ number: 4, name_with_owner: repo.name, state: "closed", merged_at: at },
	];
	const now = new Date().toISOString();
	seeded = true;
	rows(
		[
			insertAccountSql(account, "nocoo", now),
			mintTokenSql(account, token, ["observations:read"], "0", now),
			mintTokenSql(account, restricted, ["app:read"], "1", now),
			snapshot("repos", { repos: [{ name_with_owner: repo.name }], fetched_at: at }),
			snapshot("prs", { pull_requests: list, fetched_at: at }),
			snapshot("repo:nocoo/app:prs", { pull_requests: list, fetched_at: at }),
			snapshot("factory", publication),
			snapshot("factory:nocoo/app:prs", {
				runId: publication.runId,
				items: list,
				next: null,
				ranges: [],
				coverage: { ...repo.coverage.prs, status: "complete", fetchedAt: at },
			}),
		].join("\n"),
	);
});
afterAll(() => {
	if (seeded) rows(`DELETE FROM accounts WHERE id=${quote(account)};`);
});

const get = (path: string, bearer = token, selected = account) =>
	machineApi(`v1/accounts/${selected}/${path}`, bearer);

it("returns consistent known and legacy PR state on all three read-only endpoints", async () => {
	const stateSql = `SELECT * FROM refresh_snapshots WHERE account_id=${quote(account)} ORDER BY kind; SELECT * FROM api_tokens WHERE account_id=${quote(account)} ORDER BY id;`;
	const calls = await githubHitCount();
	const before = rows(stateSql);
	for (const path of paths) {
		const response = await get(path);
		expect(response.status).toBe(200);
		const body = (await response.json()) as { data: Record<string, unknown>; fetchedAt: string };
		expect(body.fetchedAt).toBe(at);
		expect(body.data[path.startsWith("factory") ? "items" : "pull_requests"]).toMatchObject([
			{ number: 1, state: null, ...unknown },
			{ number: 2, state: "open", ...known },
			{ number: 3, state: "closed", ...unknown },
			{ number: 4, state: "merged", ...unknown },
		]);
	}
	expect(await githubHitCount()).toBe(calls);
	expect(rows(stateSql)).toEqual(before);
});

it("enforces auth, scope, account and strict query boundaries for all PR endpoints", async () => {
	for (const path of paths) {
		expect((await get(path, "invalid")).status).toBe(401);
		expect((await get(path, restricted)).status).toBe(403);
		expect((await get(path, token, "outside")).status).toBe(403);
		const invalid = await get(`${path}?unexpected=1`);
		expect(invalid.status).toBe(400);
		expect(await invalid.json()).toMatchObject({ error: { code: "validation_failed" } });
	}
	expect((await get("repos/nocoo/missing/prs")).status).toBe(404);
	expect((await get("factory/repos/nocoo/missing/prs")).status).toBe(404);
});
