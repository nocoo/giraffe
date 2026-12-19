import { afterAll, beforeAll, expect, it } from "bun:test";
import { dailyReport } from "../fixtures/daily-report";
import {
	githubHitCount,
	insertAccountSql,
	machineApi,
	mintTokenSql,
	quote,
	randomAccountId,
	randomBearer,
	localD1Rows as rows,
} from "./harness";

const account = randomAccountId();
const writer = randomBearer();
const reader = randomBearer();
const wrong = randomBearer();
let seeded = false;

const request = (
	resource: string,
	method = "GET",
	body?: unknown,
	token = writer,
	headers: Record<string, string> = {},
	selected = account,
) => machineApi(`v1/accounts/${selected}/agent/${resource}`, token, method, body, headers);

const input = (date = "2026-10-22", headline = "Daily delivery review") => ({
	type: "github-daily",
	status: "completed",
	payload: dailyReport(date, headline).payload,
});

beforeAll(() => {
	const now = new Date().toISOString();
	seeded = true;
	rows(
		[
			insertAccountSql(account, `daily-${account}`, now),
			mintTokenSql(account, writer, ["agent:read", "agent:write"], "writer", now),
			mintTokenSql(account, reader, ["agent:read"], "reader", now),
			mintTokenSql(account, wrong, ["app:read", "app:write", "observations:read"], "wrong", now),
		].join("\n"),
	);
});
afterAll(() => {
	if (seeded) rows(`DELETE FROM accounts WHERE id=${quote(account)};`);
});

it("R8 HTTP creates one daily per date, versions replacements and rejects invalid writes without changing latest", async () => {
	const created = await request("reports", "POST", input());
	expect(created.status).toBe(201);
	const original = (await created.json()).item;
	expect(original).toMatchObject({ id: "github-daily-2026-10-22", revision: 1, repository: null });
	const updated = await request("reports", "POST", input("2026-10-22", "Revised daily review"));
	expect(updated.status).toBe(200);
	const revised = (await updated.json()).item;
	expect(revised).toMatchObject({ id: original.id, revision: 2, created_at: original.created_at });
	for (const patch of [
		{ ...input(), repository: "owner/app" },
		{ ...input(), payload: { ...input().payload, scope: "global" } },
		{ ...input(), payload: { ...input().payload, links: { xray: "javascript:alert(1)" } } },
		{
			...input(),
			payload: {
				...input().payload,
				sections: [
					{
						...input().payload.sections[0],
						items: Array.from({ length: 51 }, () => input().payload.sections[0].items[0]),
					},
				],
			},
		},
	])
		expect((await request("reports", "POST", patch)).status).toBe(400);
	expect(
		(await request(`reports/${original.id}`, "PATCH", { revision: 1, payload: input().payload }))
			.status,
	).toBe(409);
	const latest = await request("reports/latest?type=github-daily", "GET", undefined, reader);
	expect(latest.status).toBe(200);
	expect(await latest.json()).toMatchObject({
		account_id: account,
		item: revised,
		invalidCount: 0,
	});
	const etag = latest.headers.get("etag");
	expect(etag).toMatch(/^".+"$/);
	const cached = await request("reports/latest?type=github-daily", "GET", undefined, reader, {
		"if-none-match": etag ?? "",
	});
	expect(cached.status).toBe(304);
	expect(await cached.text()).toBe("");
	expect(cached.headers.get("cache-control")).toBe("private, no-store");
	expect(cached.headers.get("vary")).toContain("Authorization");
});

it("R8 HTTP preserves generic report CRUD and the latest resource ID while selecting exact generation instants", async () => {
	const resources = [
		{
			id: "latest",
			payload: { generatedAt: "2026-10-22T00:00:00.00010Z", opaque: { keep: true } },
		},
		{ id: "aa-newer", payload: { generatedAt: "2026-10-22T08:00:00.00011+08:00" } },
	];
	for (const value of resources)
		expect(
			(await request("reports", "POST", { ...value, type: "legacy-report", status: "ready" }))
				.status,
		).toBe(201);
	expect(
		(await request("reports", "POST", { ...resources[0], type: "legacy-report", status: "ready" }))
			.status,
	).toBe(409);
	expect(await (await request("reports/latest")).json()).toMatchObject({
		item: { id: "latest", payload: resources[0].payload },
	});
	expect(await (await request("reports/latest?type=legacy-report")).json()).toMatchObject({
		item: { id: "aa-newer" },
	});
	const page = await (await request("reports?type=legacy-report&limit=1")).json();
	expect(page).toMatchObject({
		account_id: account,
		items: [{ id: "aa-newer" }],
		nextCursor: "aa-newer",
	});
	expect(
		await (await request(`reports?type=legacy-report&cursor=${page.nextCursor}`)).json(),
	).toMatchObject({ items: [{ id: "latest" }], nextCursor: null });
	expect(
		(await request("reports/latest", "PATCH", { revision: 1, status: "completed" })).status,
	).toBe(200);
	expect((await request("reports/latest?revision=2", "DELETE")).status).toBe(204);
	expect(await (await request("reports/latest?type=not-present")).json()).toMatchObject({
		item: null,
	});
});

it("R8 HTTP machine latest hides legacy invalid daily rows and never mutates GET state", async () => {
	const now = new Date().toISOString();
	rows(
		`INSERT INTO agent_resources(account_id,collection,id,repository,type,status,payload,created_at,updated_at) VALUES(${quote(account)},'reports','legacy-invalid',NULL,'github-daily','completed','{}',${quote(now)},${quote(now)});`,
	);
	try {
		const stateSql = `SELECT * FROM api_tokens WHERE account_id=${quote(account)} ORDER BY id; SELECT * FROM agent_resources WHERE account_id=${quote(account)} ORDER BY id;`;
		const before = rows(stateSql);
		const calls = await githubHitCount();
		const response = await request("reports/latest?type=github-daily", "GET", undefined, reader);
		expect(response.status).toBe(200);
		expect(((await response.json()) as { invalidCount: number }).invalidCount).toBe(1);
		const cached = await request("reports/latest?type=github-daily", "GET", undefined, reader, {
			"if-none-match": response.headers.get("etag") ?? "",
		});
		expect(cached.status).toBe(304);
		expect(cached.headers.get("cache-control")).toBe("private, no-store");
		expect(cached.headers.get("vary")).toContain("Authorization");
		expect(cached.headers.get("referrer-policy")).toBe("no-referrer");
		for (const token of [wrong, "invalid"])
			expect(
				(
					await request("reports/latest?type=github-daily", "GET", undefined, token, {
						"if-none-match": "*",
					})
				).status,
			).toBe(token === wrong ? 403 : 401);
		expect((await request("reports", "POST", input(), reader)).status).toBe(403);
		expect(
			(
				await request(
					"reports/latest?type=github-daily",
					"GET",
					undefined,
					reader,
					{},
					"z".repeat(21),
				)
			).status,
		).toBe(403);
		for (const query of [
			"type=github-daily&unknown=1",
			"type=github-daily&type=other",
			"type=bad!",
		])
			expect((await request(`reports/latest?${query}`)).status).toBe(400);
		expect(rows(stateSql)).toEqual(before);
		expect(await githubHitCount()).toBe(calls);
	} finally {
		rows(`DELETE FROM agent_resources WHERE account_id=${quote(account)} AND id='legacy-invalid';`);
	}
});
