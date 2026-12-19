import { afterAll, beforeAll, expect, it } from "bun:test";
import type { RepoAgentState } from "../../apps/web/src/lib/repo-agent-state";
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
const owner = `state-${account}`;
const repository = `${owner}/app`;
const bearer = randomBearer();
const wrongScope = randomBearer();
let seeded = false;

const request = (
	method = "GET",
	body?: unknown,
	headers: Record<string, string> = {},
	name = repository,
	selected = account,
	query = "",
) => {
	const token = headers.authorization ? null : bearer;
	return machineApi(
		`v1/accounts/${selected}/repos/${name}/agent-state${query}`,
		token,
		method,
		body,
		headers,
	);
};

beforeAll(() => {
	const now = new Date().toISOString();
	seeded = true;
	rows(
		[
			insertAccountSql(account, owner, now),
			mintTokenSql(account, bearer, ["app:read", "app:write", "observations:read"], "reader", now),
			mintTokenSql(
				account,
				wrongScope,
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

it("R5 HTTP creates, reads, updates with header precedence and rejects optimistic races or missing/stale revisions", async () => {
	const empty = await request();
	expect(empty.status).toBe(200);
	expect(empty.headers.get("etag")).toBe('"0"');
	expect(await empty.json()).toMatchObject({ payload: null, revision: null });
	const created = await request(
		"PUT",
		{ payload: { summary: "reviewed", status: "attention", memory: { arbitrary: [null, 1] } } },
		{ "if-match": '"0"' },
	);
	expect(created.status).toBe(200);
	expect(await created.json()).toMatchObject({ revision: 1, updated_by: `${account}-reader` });
	const duplicate = await request("PUT", { payload: {} }, { "if-match": '"0"' });
	expect(duplicate.status).toBe(409);
	expect(await duplicate.json()).toMatchObject({ error: { code: "revision_conflict" } });
	expect((await request("PUT", { payload: {} })).status).toBe(428);
	expect((await request("PUT", { revision: 2, payload: {} })).status).toBe(409);
	expect(
		(
			await request(
				"PUT",
				{ revision: 99, payload: { summary: "reviewed", status: "ok" } },
				{ "if-match": '"1"' },
			)
		).status,
	).toBe(200);
	const race = await Promise.all(
		["left", "right"].map((summary) =>
			request("PUT", { revision: 2, payload: { summary, status: "ok" } }),
		),
	);
	expect(race.map((response) => response.status).sort()).toEqual([200, 409]);
	expect(((await (await request()).json()) as RepoAgentState).revision).toBe(3);
});

it("R5 HTTP validates Unicode bytes, strict queries/scopes/account isolation and unsupported preconditions", async () => {
	const payload = { x: `${"界".repeat(5458)}xx` };
	expect(Buffer.byteLength(JSON.stringify(payload))).toBe(16384);
	expect((await request("PUT", { revision: 3, payload })).status).toBe(200);
	const tooLarge = await request("PUT", { revision: 4, payload: { x: `${payload.x}x` } });
	expect(tooLarge.status).toBe(400);
	expect(await tooLarge.json()).toMatchObject({ error: { code: "payload_too_large" } });
	for (const body of [{ payload: null }, { payload: [] }, { payload: {}, unknown: true }]) {
		const response = await request("PUT", body);
		expect(response.status).toBe(400);
		expect(await response.json()).toMatchObject({ error: { code: "invalid_payload" } });
	}
	for (const header of ["*", 'W/"4"', '"00"', "4"])
		expect((await request("PUT", { payload: {} }, { "if-match": header })).status).toBe(400);
	expect((await request("GET", undefined, { authorization: `Bearer ${wrongScope}` })).status).toBe(
		403,
	);
	expect(
		(await request("PUT", { payload: {} }, { authorization: `Bearer ${wrongScope}` })).status,
	).toBe(403);
	expect((await request("GET", undefined, { authorization: "Bearer invalid" })).status).toBe(401);
	expect((await request("GET", undefined, {}, repository, "z".repeat(21))).status).toBe(403);
	expect((await request("GET", undefined, {}, repository, account, "?x=1")).status).toBe(400);
	expect((await request("GET", undefined, {}, `${owner}/missing`)).status).toBe(404);
});

it("R5 HTTP browser reads current renamed state without false 304 or GET writes", async () => {
	const renamed = `${owner}/renamed`;
	rows(
		`UPDATE refresh_catalog SET repo=${quote(renamed)},payload=json_set(payload,'$.name_with_owner',${quote(renamed)}) WHERE account_id=${quote(account)} AND repo_id='R_app';`,
	);
	await withActiveAccount(account, async () => {
		const stateSql = `SELECT * FROM repo_agent_state WHERE account_id=${quote(account)}; SELECT * FROM api_tokens WHERE account_id=${quote(account)} ORDER BY id;`;
		const before = rows(stateSql);
		const calls = await githubHitCount();
		const response = await browserApi(`repos/${renamed}/agent-state`, "GET", undefined, {
			"if-none-match": '"4"',
		});
		expect(response.status).toBe(200);
		expect(response.headers.get("etag")).toBe('"4"');
		expect(response.headers.get("cache-control")).toBe("private, no-store");
		expect(await response.json()).toMatchObject({
			account_id: account,
			repo: renamed,
			repo_removed: false,
			revision: 4,
		});
		expect(rows(stateSql)).toEqual(before);
		expect(await githubHitCount()).toBe(calls);
		expect(
			(
				await request(
					"PUT",
					{ revision: 4, payload: { summary: "retained", status: "blocked" } },
					{},
					renamed,
				)
			).status,
		).toBe(200);
		expect((await request()).status).toBe(404);
	});
});

it("R5 HTTP protects special-name scopes, identity-safe revisions and opaque JSON validation", async () => {
	const seed = (identity: string, name: string) =>
		rows(savedRepositorySql(account, identity, name, new Date().toISOString()));
	for (const [identity, name] of [
		["R_agent", `${owner}/agent`],
		["R_owner", "agent/app"],
	] as const) {
		seed(identity, name);
		for (const method of ["GET", "PUT"])
			expect(
				(
					await request(
						method,
						method === "PUT" ? { payload: { summary: "forbidden" } } : undefined,
						{ authorization: `Bearer ${wrongScope}` },
						name,
					)
				).status,
			).toBe(403);
		expect((await request("GET", undefined, {}, name)).status).toBe(200);
		const payload = JSON.parse('{"summary":"original","__proto__":{"value":"opaque"}}');
		const created = await request("PUT", { payload }, {}, name);
		expect(created.status).toBe(200);
		const original = (await created.json()) as RepoAgentState;
		expect(JSON.stringify(original.payload)).toBe(JSON.stringify(payload));
		const oversized = JSON.parse(`{"__proto__":{"value":"${"x".repeat(17000)}"}}`);
		expect(
			(await request("PUT", { revision: original.revision, payload: oversized }, {}, name)).status,
		).toBe(400);
		const nested = JSON.parse(`${'{"nested":'.repeat(1001)}null${"}".repeat(1001)}`);
		expect(
			(await request("PUT", { revision: original.revision, payload: nested }, {}, name)).status,
		).toBe(400);
		rows(
			`UPDATE refresh_catalog SET active=0 WHERE account_id=${quote(account)} AND repo_id=${quote(identity)};`,
		);
		seed(`${identity}_new`, name);
		const fresh = await request("PUT", { payload: { summary: "replacement" } }, {}, name);
		expect(fresh.status).toBe(200);
		const replacement = (await fresh.json()) as RepoAgentState;
		expect(replacement.revision).not.toBe(original.revision);
		for (const header of [true, false])
			expect(
				(
					await request(
						"PUT",
						{ ...(header ? {} : { revision: original.revision }), payload: { summary: "stale" } },
						header ? { "if-match": `"${original.revision}"` } : {},
						name,
					)
				).status,
			).toBe(409);
		expect(
			((await (await request("GET", undefined, {}, name)).json()) as RepoAgentState).payload,
		).toEqual({ summary: "replacement" });
	}
});
