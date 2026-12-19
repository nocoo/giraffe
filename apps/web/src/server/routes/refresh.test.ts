import { expect, it, vi } from "bun:test";
import { sqliteFixture } from "../../../../../tests/fixtures/sqlite";
import type { Env } from "../env";
import { createApp } from "../index";
import { createApiToken } from "../lib/api-tokens";
import { createDb } from "../lib/db/d1";
import { parseRefreshParams } from "../lib/refresh-params";
import {
	cancelRefreshRun,
	createRefreshRun,
	getRefreshRun,
	saveRefreshRun,
	terminalRefreshStatus,
} from "../lib/refresh-store";

async function fixture(
	scopes: ("app:read" | "app:write" | "observations:read")[] = ["app:read", "app:write"],
) {
	const raw = sqliteFixture();
	const accountId = "a".repeat(21);
	await raw
		.prepare(
			"INSERT INTO accounts(id,login,token_ciphertext,token_last4,is_active,created_at,updated_at) VALUES(?,'octo','encrypted','xxxx',1,'t','t')",
		)
		.bind(accountId)
		.run();
	const db = createDb(raw);
	const token = await createApiToken(db, {
		accountId,
		label: "fixture",
		scopes,
		creator: "test@local",
	});
	const env = {
		DB: raw,
		ENVIRONMENT: "development",
		GITHUB_API_BASE: "http://fixture",
		REFRESH_RUNNER: {
			getByName: (account: string) => ({
				fetch: async (request: Request) => {
					const path = new URL(request.url).pathname;
					const body = (await request.json()) as { params?: unknown; id?: string };
					if (path === "/cancel") {
						const run = await getRefreshRun(createDb(raw), account, body.id ?? "");
						if (!run) return Response.json({ error: { code: "not_found" } }, { status: 404 });
						const cancelled = cancelRefreshRun(run, new Date().toISOString());
						if (cancelled !== run) await saveRefreshRun(createDb(raw), cancelled);
						return Response.json(cancelled, {
							status: terminalRefreshStatus(cancelled.status) ? 200 : 202,
						});
					}
					return Response.json(
						await createRefreshRun(
							createDb(raw),
							account,
							parseRefreshParams(body.params),
							"manual",
							new Date().toISOString(),
						),
						{ status: 202 },
					);
				},
			}),
		},
	} as unknown as Env;
	const call = (path: string, method = "GET", body?: unknown, machine = true) =>
		createApp().request(
			`http://localhost/api/${machine ? `v1/accounts/${accountId}/` : ""}${path}`,
			{
				method,
				headers: machine
					? { authorization: `Bearer ${token.token}`, "content-type": "application/json" }
					: { origin: "https://giraffe.dev.hexly.ai", "content-type": "application/json" },
				...(body === undefined ? {} : { body: JSON.stringify(body) }),
			},
			env,
			{
				waitUntil: (work: Promise<unknown>) => {
					background.push(work);
				},
				passThroughOnException() {},
				props: {},
			},
		);
	const background: Promise<unknown>[] = [];
	return { call, raw, env, accountId, token, background };
}

it.each(["reset", "stalled"])(
	"persists browser and machine cancellation without waiting for a %s durable object",
	async (failure) => {
		const wake = vi.fn(() =>
			failure === "reset"
				? Promise.reject(new Error("Durable Object exceeded its CPU time limit and was reset."))
				: new Promise<Response>(() => {}),
		);
		for (const machine of [false, true]) {
			const { call, raw, env, accountId, background } = await fixture();
			const run = await createRefreshRun(
				createDb(raw),
				accountId,
				parseRefreshParams({}),
				"manual",
				new Date().toISOString(),
			);
			await saveRefreshRun(createDb(raw), { ...run, status: "running", phase: "repos" });
			env.REFRESH_RUNNER = {
				getByName: () => ({ fetch: wake }),
			} as unknown as DurableObjectNamespace;
			const response = await call(`refresh-runs/${run.id}/cancel`, "POST", undefined, machine);
			expect(response.status).toBe(202);
			expect(await response.json()).toMatchObject({ status: "running", cancelRequested: true });
			expect(await getRefreshRun(createDb(raw), accountId, run.id)).toMatchObject({
				cancelRequested: true,
			});
			expect(background).toHaveLength(1);
			if (failure === "reset") await Promise.all(background);
		}
		expect(wake).toHaveBeenCalledTimes(2);
	},
);
it("starts and reads the same unified run through browser and scoped machine APIs", async () => {
	const { call } = await fixture();
	expect((await call("refresh-runs/latest")).status).toBe(409);
	expect(await (await call("refresh-runs")).json()).toMatchObject({
		items: [],
		collectionAvailable: true,
	});
	const response = await call("refresh-runs", "POST", { repo: "octo/hello", force: true });
	expect(response.status).toBe(202);
	const run = (await response.json()) as { id: string };
	for (const machine of [true, false]) {
		expect(
			await (await call(`refresh-runs/${run.id}`, "GET", undefined, machine)).json(),
		).toMatchObject({ id: run.id, params: { repo: "octo/hello", force: true } });
		expect(
			await (await call("refresh-runs/latest", "GET", undefined, machine)).json(),
		).toMatchObject({ id: run.id });
	}
	expect((await call("refresh-runs/missing")).status).toBe(404);
	expect(await (await call("settings")).json()).toMatchObject({
		collectionAvailable: true,
		schedules: [{ timezone: "Asia/Shanghai", time: "03:00", scope: "starred" }],
	});
});
it.each([true, false])("accepts starred lookback through the API (machine=%s)", async (machine) => {
	const { call } = await fixture();
	const response = await call("refresh-runs", "POST", { lookbackDays: 90 }, machine);
	expect(response.status).toBe(202);
	const run = (await response.json()) as { id: string };
	expect(
		await (await call(`refresh-runs/${run.id}`, "GET", undefined, machine)).json(),
	).toMatchObject({ params: { lookbackDays: 90, timezone: "Asia/Shanghai", force: false } });
});
it("validates run methods and parameters before durable dispatch", async () => {
	const { call } = await fixture();
	for (const body of [
		{ mode: "quick" },
		{ dimensions: [] },
		{ repo: "bad" },
		{ since: "2026-02-30" },
	])
		expect((await call("refresh-runs", "POST", body)).status).toBe(400);
	for (const path of ["refresh-runs", "refresh-runs/latest", "refresh-runs/id"]) {
		expect((await call(path, "PUT", {})).status).toBe(405);
		expect((await call(`${path}?mode=full`)).status).toBe(400);
	}
	expect((await call("refresh-runs/id", "POST", {})).status).toBe(405);
});
it("requires app scopes, account fencing and same-origin browser writes", async () => {
	const scoped = await fixture(["observations:read"]);
	expect((await scoped.call("refresh-runs")).status).toBe(403);
	expect((await scoped.call("refresh-runs", "POST", {})).status).toBe(403);
	const { env, call } = await fixture();
	expect(
		(
			await createApp().request(
				"http://localhost/api/refresh-runs",
				{ method: "POST", headers: { origin: "https://evil.test" }, body: "{}" },
				env,
			)
		).status,
	).toBe(403);
	expect(
		(await createApp().request("http://localhost/api/v1/accounts/other/refresh-runs", {}, env))
			.status,
	).toBe(401);
	expect((await call("refresh-runs", "POST", {}, false)).status).toBe(202);
});
it("keeps GETs read-only and reports missing active accounts", async () => {
	const { raw, call } = await fixture();
	const changes = await raw.prepare("SELECT total_changes() AS count").first();
	await call("refresh-runs");
	await call("refresh-runs/latest");
	await call("refresh-runs/missing");
	expect(await raw.prepare("SELECT total_changes() AS count").first()).toEqual(changes);
	await raw.prepare("UPDATE accounts SET is_active=0").run();
	expect((await call("refresh-runs", "GET", undefined, false)).status).toBe(404);
});
it("accepts the default refresh with an empty request body", async () => {
	const { call } = await fixture();
	expect((await call("refresh-runs", "POST")).status).toBe(202);
});
it("cancels through browser and machine POST with explicit terminal states", async () => {
	const { call } = await fixture();
	const run = (await (await call("refresh-runs", "POST", {}, false)).json()) as { id: string };
	const cancelled = await call(`refresh-runs/${run.id}/cancel`, "POST", undefined, false);
	expect(cancelled.status).toBe(200);
	expect(await cancelled.json()).toMatchObject({
		id: run.id,
		status: "cancelled",
		phase: "done",
		cancelRequested: true,
	});
	const machine = await call(`refresh-runs/${run.id}/cancel`, "POST");
	expect(machine.status).toBe(200);
	expect(await machine.json()).toMatchObject({ status: "cancelled" });
	expect(await (await call("refresh-runs/latest", "GET", undefined, false)).json()).toMatchObject({
		id: run.id,
		status: "cancelled",
		phase: "done",
	});
	expect((await call("refresh-runs/missing/cancel", "POST", undefined, false)).status).toBe(404);
	expect((await call("refresh-runs/missing/cancel", "POST")).status).toBe(404);
	for (const machine of [false, true])
		expect((await call(`refresh-runs/${run.id}/cancel`, "GET", undefined, machine)).status).toBe(
			405,
		);
});
it("requires app:write, same-origin and the machine account fence for cancellation", async () => {
	const readOnly = await fixture(["app:read"]);
	expect((await readOnly.call("refresh-runs/run-1/cancel", "POST")).status).toBe(403);
	const observations = await fixture(["observations:read"]);
	expect(
		(await observations.call("refresh-runs/run-1/cancel", "POST", undefined, true)).status,
	).toBe(403);
	const { call, env, token } = await fixture();
	const created = (await (await call("refresh-runs", "POST", {})).json()) as { id: string };
	expect(
		(
			await createApp().request(
				`http://localhost/api/refresh-runs/${created.id}/cancel`,
				{ method: "POST", headers: { origin: "https://evil.test" } },
				env,
			)
		).status,
	).toBe(403);
	expect(
		(
			await createApp().request(
				`http://localhost/api/v1/accounts/other/refresh-runs/${created.id}/cancel`,
				{ method: "POST", headers: { authorization: `Bearer ${token.token}` } },
				env,
			)
		).status,
	).toBe(403);
	expect((await call(`refresh-runs/${created.id}/cancel?mode=full`, "POST")).status).toBe(400);
	expect((await call(`refresh-runs/${created.id}/cancel`, "POST")).status).toBe(200);
	expect((await call(`refresh-runs/${created.id}/cancel`, "POST")).status).toBe(200);
});
