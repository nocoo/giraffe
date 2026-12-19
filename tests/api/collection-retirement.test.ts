import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "bun:test";
import {
	browserApi,
	E2E_BASE,
	E2E_ORIGIN,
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
const observer = randomBearer();
const expired = randomBearer();
const revoked = randomBearer();
let seeded = false;

const request = (
	path: string,
	method = "GET",
	body?: unknown,
	bearer: string | null = writer,
	selected = account,
) => machineApi(`v1/accounts/${selected}/${path}`, bearer, method, body);

beforeAll(() => {
	const now = new Date().toISOString();
	rows(
		[
			insertAccountSql(account, `retired-${account}`, now),
			mintTokenSql(account, writer, ["app:read", "app:write"], "writer", now),
			mintTokenSql(account, reader, ["app:read"], "reader", now),
			mintTokenSql(
				account,
				observer,
				["observations:read", "agent:read", "agent:write"],
				"observer",
				now,
			),
			mintTokenSql(account, expired, ["app:read", "app:write"], "expired", now, {
				createdAt: "2024-01-01T00:00:00.000Z",
				expiresAt: "2025-01-01T00:00:00.000Z",
			}),
			mintTokenSql(account, revoked, ["app:read", "app:write"], "revoked", now, { revokedAt: now }),
		].join("\n"),
	);
	seeded = true;
});
afterAll(() => {
	if (seeded) rows(`DELETE FROM accounts WHERE id=${quote(account)};`);
});

const savedState = () =>
	rows(
		["api_tokens", "agent_resources", "refresh_runs", "refresh_snapshots", "accounts"]
			.map((t) => `SELECT * FROM ${t} ORDER BY rowid;`)
			.join("\n"),
	);

const unavailable = async (response: Response, status = 404) => {
	expect(response.status).toBe(status);
	expect(response.headers.get("cache-control")).toBe("private, no-store");
	expect(response.headers.get("vary")).toContain("Authorization");
	expect(response.headers.get("referrer-policy")).toBe("no-referrer");
	expect(await response.json()).toMatchObject({
		error: { code: status === 400 ? "validation_failed" : "not_found" },
	});
};

it("never revives legacy runs or modes when unified refresh is available", async () => {
	const before = savedState();
	const upstream = await githubHitCount();
	expect((await request("refresh-runs/latest")).status).toBe(409);
	for (const kind of ["?kind=daily", "?kind=weekly", "?kind=catalog", "?kind=invalid&x=1"])
		await unavailable(await request(`refresh-runs/latest${kind}`), 400);
	for (const bearer of [writer, reader]) {
		const list = await request("refresh-runs", "GET", undefined, bearer);
		expect(list.status).toBe(200);
		expect(await list.json()).toMatchObject({ items: [], collectionAvailable: true });
		const settings = await request("settings", "GET", undefined, bearer);
		expect(settings.status).toBe(200);
		expect(await settings.json()).toMatchObject({
			account_id: account,
			schedules: [{ time: "03:00", timezone: "Asia/Shanghai", scope: "starred" }],
			collectionAvailable: true,
		});
	}
	for (const mode of ["catalog", "refresh"])
		for (const depth of ["quick", "deep", "full"])
			await unavailable(
				await request("refresh-runs", "POST", {
					requestKey: randomUUID(),
					mode,
					depth,
					scope: "all",
				}),
				400,
			);
	for (const action of ["pause", "resume", "cancel"])
		for (const id of [`old-${account}`, "missing"])
			await unavailable(await request(`refresh-runs/${id}/control`, "POST", { action }));
	for (const kind of ["daily", "weekly", "catalog"])
		for (const method of ["PUT", "DELETE"])
			await unavailable(
				await request(`schedules/${kind}`, method, { enabled: true, times: ["08:00"] }),
			);
	expect(savedState()).toEqual(before);
	expect(await githubHitCount()).toBe(upstream);
});

it("authenticates and authorizes before returning retired collection responses without token activity writes", async () => {
	const before = savedState();
	const upstream = await githubHitCount();
	for (const [path, method] of [
		["refresh-runs", "GET"],
		["refresh-runs/latest?kind=daily", "GET"],
		["settings", "GET"],
		["refresh-runs", "POST"],
		["refresh-runs/old/control", "POST"],
		["refresh-runs/old/cancel", "POST"],
		["schedules/daily", "PUT"],
		["schedules/weekly", "DELETE"],
	] as const) {
		for (const bearer of [null, "invalid", expired, revoked]) {
			const response = await request(path, method, undefined, bearer);
			expect(response.status).toBe(401);
			expect(await response.json()).toMatchObject({ error: { code: "token_unauthorized" } });
		}
		expect((await request(path, method, undefined, observer)).status).toBe(403);
		expect((await request(path, method, undefined, writer, "z".repeat(21))).status).toBe(403);
		if (method !== "GET") expect((await request(path, method, undefined, reader)).status).toBe(403);
	}
	for (const [path, method] of [
		["refresh-runs", "PUT"],
		["refresh-runs/latest", "POST"],
		["refresh-runs/latest", "HEAD"],
	] as const)
		expect((await request(path, method)).status).toBe(405);
	for (const [path, method] of [
		["refresh-runs/old/control", "GET"],
		["schedules/daily", "GET"],
		["schedules/daily", "POST"],
	] as const)
		expect((await request(path, method)).status).toBe(404);
	expect((await request("refresh-runs?x=1")).status).toBe(400);
	expect(savedState()).toEqual(before);
	expect(await githubHitCount()).toBe(upstream);
});

it("removes browser refresh and analysis projections behind Access without upstream calls or database writes", async () => {
	const before = savedState();
	const upstream = await githubHitCount();
	for (const [path, method] of [
		["refresh", "POST"],
		["factory/refresh", "POST"],
		["factory/runs", "POST"],
		["factory/runs/old/control", "POST"],
		["refresh/schedules/daily", "POST"],
		["refresh/schedules/weekly", "POST"],
		["factory/runs", "GET"],
		["factory/runs/latest?kind=daily", "GET"],
		["refresh/settings", "GET"],
		["refresh/times", "GET"],
		[`agent/accounts/${account}/analysis/reports`, "GET"],
		[`agent/accounts/${account}/analysis/daily`, "GET"],
		[`agent/accounts/${account}/reports/latest?type=github-daily`, "GET"],
		[`agent/accounts/${account}/records`, "POST"],
		[`agent/accounts/${account}/records`, "GET"],
		[`agent/accounts/${account}/jobs`, "GET"],
		[`agent/accounts/${account}/reports`, "GET"],
		[`agent/accounts/${account}/sources`, "GET"],
	] as const) {
		expect((await browserApi(path, method)).status, `${method} ${path}`).toBe(404);
		if (process.env.GIRAFFE_SUITE === "B")
			for (const assertion of [
				undefined,
				process.env.GIRAFFE_JWT_BAD_AUD,
				process.env.GIRAFFE_JWT_BAD_SIG,
			]) {
				const unauthenticated = await fetch(`${E2E_BASE}/api/${path}`, {
					method,
					headers: {
						origin: E2E_ORIGIN,
						...(assertion ? { "Cf-Access-Jwt-Assertion": assertion } : {}),
					},
				});
				expect(unauthenticated.status).toBe(401);
			}
	}
	expect(savedState()).toEqual(before);
	expect(await githubHitCount()).toBe(upstream);
});
