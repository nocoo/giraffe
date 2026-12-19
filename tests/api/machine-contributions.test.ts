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
const bearer = randomBearer();
const wrongScope = randomBearer();
const expired = randomBearer();
const at = "2026-10-20T12:00:00.000Z";
const snapshot = factoryFixture();
let seeded = false;

const save = () => rows(savedSnapshotSql(account, "factory", { ...snapshot }, at));
const request = (
	query = "",
	token: string | null = bearer,
	tag?: string,
	method = "GET",
	selectedAccount = account,
) =>
	machineApi(
		`v1/accounts/${selectedAccount}/contributions${query}`,
		token,
		method,
		undefined,
		tag ? { "If-None-Match": tag } : {},
	);

beforeAll(() => {
	snapshot.account_id = account;
	snapshot.runId = `contributions-${account}`;
	snapshot.window = { since: "2026-10-19T00:00:00.000Z", until: at };
	snapshot.contributionStatus = "complete";
	snapshot.contribution = {
		total: 12,
		restricted: 1,
		fetchedAt: at,
		observedAt: at,
		timezone: "github",
		typeWindowTimezone: "UTC",
		typesStatus: "complete",
		partial: true,
		days: [
			{
				date: "2026-10-19",
				count: 9,
				partial: false,
				observedAt: at,
				types: {
					commits: 3,
					issues: 1,
					pullRequests: 2,
					pullRequestReviews: 1,
					restricted: 1,
					repositories: 1,
				},
				breakdown: "complete",
			},
			{
				date: "2026-10-20",
				count: 3,
				partial: true,
				observedAt: at,
				types: {
					commits: 2,
					issues: 0,
					pullRequests: 1,
					pullRequestReviews: 0,
					restricted: 0,
					repositories: 0,
				},
				breakdown: "complete",
			},
		],
	};
	snapshot.contributionObservation = {
		version: `calendar-${account}`,
		window: structuredClone(snapshot.window),
		fetchedAt: at,
	};
	const now = new Date().toISOString();
	seeded = true;
	rows(
		[
			insertAccountSql(account, `contributions-${account}`, now),
			mintTokenSql(account, bearer, ["observations:read"], "reader", now),
			mintTokenSql(account, wrongScope, ["agent:read"], "agent", now),
			mintTokenSql(account, expired, ["observations:read"], "expired", now, {
				createdAt: "2024-12-31T00:00:00.000Z",
				expiresAt: "2025-01-01T00:00:00.000Z",
			}),
			savedSnapshotSql(account, "factory", { ...snapshot }, at),
		].join("\n"),
	);
});
afterAll(() => {
	if (seeded) rows(`DELETE FROM accounts WHERE id=${quote(account)};`);
});

it("reads typed inclusive daily contributions and validates conditional polling without writes or upstream traffic", async () => {
	const stateSql = `SELECT kind,payload,fetched_at FROM refresh_snapshots WHERE account_id=${quote(account)} ORDER BY kind; SELECT * FROM api_tokens WHERE account_id=${quote(account)} ORDER BY id;`;
	const count = await githubHitCount();
	const before = rows(stateSql);
	const response = await request("?since=2026-10-19&until=2026-10-20");
	expect(response.status).toBe(200);
	expect(await response.json()).toMatchObject({
		account_id: account,
		sourceVersion: `calendar-${account}`,
		fetchedAt: at,
		freshness: { oldestAt: at, latestAt: at, total: 2, missing: 0 },
		data: {
			total: 12,
			partial: true,
			observedAt: at,
			timezone: "github",
			typeWindowTimezone: "UTC",
			days: snapshot.contribution?.days,
		},
	});
	const tag = response.headers.get("etag");
	expect(tag).toMatch(/^"[a-f0-9]{64}"$/);
	const conditional = await request("?since=2026-10-19&until=2026-10-20", bearer, `W/${tag}`);
	expect(conditional.status).toBe(304);
	expect(await conditional.text()).toBe("");
	for (const [name, value] of [
		["cache-control", "private, no-store"],
		["vary", "Authorization"],
		["referrer-policy", "no-referrer"],
	] as const)
		expect(conditional.headers.get(name)).toBe(value);
	expect(await (await request("?since=2026-10-20&until=2026-10-20")).json()).toMatchObject({
		data: { total: 3, days: [snapshot.contribution?.days[1]] },
	});
	for (const query of [
		"?x=1",
		"?scope=starred",
		"?since=2026-02-30",
		"?since=2026-10-20&until=2026-10-19",
		"?since=2026-01-01",
		"?since=2026-10-19&since=2026-10-20",
	]) {
		const invalid = await request(query, bearer, "*");
		expect(invalid.status, query).toBe(400);
		expect(await invalid.json()).toMatchObject({ error: { code: "validation_failed" } });
	}
	const stale = await request("?until=2026-10-21", bearer, "*");
	expect(stale.status).toBe(400);
	expect(await stale.json()).toMatchObject({
		error: { code: "contributions_calendar_stale", lastSavedDate: "2026-10-20" },
	});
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
	expect((await machineApi(`v1/accounts/${account}/contributions/unknown`, bearer)).status).toBe(
		404,
	);
	expect(await githubHitCount()).toBe(count);
	expect(rows(stateSql)).toEqual(before);
});

it("retains calendar provenance on failed refresh and reports missing calendars without fabricated zeros", async () => {
	snapshot.contributionStatus = "unavailable";
	snapshot.window.until = "2026-10-21T12:00:00.000Z";
	delete snapshot.contribution?.days[0]?.types;
	delete snapshot.contribution?.days[0]?.breakdown;
	save();
	const response = await request();
	expect(response.status).toBe(200);
	expect(await response.json()).toMatchObject({
		fetchedAt: at,
		sourceVersion: `calendar-${account}`,
		data: {
			collectionStatus: "unavailable",
			observedAt: at,
			days: [
				{
					date: "2026-10-19",
					count: 9,
					types: { commits: null, issues: null, restricted: null },
					breakdown: "unavailable",
				},
				expect.anything(),
			],
		},
	});
	snapshot.contribution = null;
	save();
	const missing = await request("", bearer, "*");
	expect(missing.status).toBe(409);
	expect(await missing.json()).toMatchObject({ error: { code: "snapshot_missing" } });
	expect(missing.headers.has("etag")).toBe(false);
});
