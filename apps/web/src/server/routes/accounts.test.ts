import { afterEach, describe, expect, it, vi } from "bun:test";
import { TEST_KEY, TEST_ORIGIN } from "../../../../../tests/fixtures/server-app";
import { seedAccount, sqliteFixture } from "../../../../../tests/fixtures/sqlite";
import type { Env } from "../env";
import { createApp } from "../index";

const PAT = `ghp_${"A".repeat(36)}`;
const headers = { origin: TEST_ORIGIN, "content-type": "application/json" };

function env(db = sqliteFixture()): Env {
	return {
		DB: db,
		ASSETS: { fetch: async () => new Response("x") } as unknown as Fetcher,
		TOKEN_ENCRYPTION_KEY_CURRENT: "1",
		TOKEN_ENCRYPTION_KEY_V1: TEST_KEY,
		ENVIRONMENT: "development",
		GITHUB_API_BASE: "http://127.0.0.1:17046",
	} as Env;
}

const stubUser = (login = "octocat", scopes = "repo, read:org, read:user, notifications") =>
	vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
		const url = String(input);
		if (url.endsWith("/user")) {
			return new Response(JSON.stringify({ login, avatar_url: "" }), {
				headers: { "X-OAuth-Scopes": scopes },
			});
		}
		throw new Error(`unexpected ${url}`);
	});

const postAccount = (e: Env, body: unknown = { token: PAT }) =>
	createApp().request(
		"http://localhost/api/accounts",
		{
			method: "POST",
			headers,
			body: typeof body === "string" ? body : JSON.stringify(body),
		},
		e,
	);

describe("accounts routes", () => {
	afterEach(() => {
		vi.stubGlobal("fetch", () => {
			throw new Error("network denied in L1");
		});
	});

	it("creates an account and lists it", async () => {
		stubUser();
		const e = env();
		const created = await postAccount(e);
		expect(created.status).toBe(201);
		const body = (await created.json()) as { id: string; login: string; is_active: boolean };
		expect(body.login).toBe("octocat");
		expect(body.is_active).toBe(true);
		const listed = await createApp().request("http://localhost/api/accounts", {}, e);
		expect(((await listed.json()) as { accounts: unknown[] }).accounts).toHaveLength(1);
		expect((await createApp().request("http://localhost/api/repos", {}, e)).status).toBe(409);
		const req = (path: string, method: string) =>
			createApp().request(
				`http://localhost/api/${path}`,
				{ method, headers: { origin: TEST_ORIGIN } },
				e,
			);
		expect((await req(`accounts/${body.id}/activate`, "POST")).status).toBe(200);
		expect((await req(`accounts/${body.id}`, "DELETE")).status).toBe(204);
		expect((await req("accounts/nope/activate", "POST")).status).toBe(404);
		for (const bad of [{ token: "nope" }, "null", { token: 1 }]) {
			expect((await postAccount(e, bad)).status).toBe(400);
		}
		expect((await req("accounts/missing", "DELETE")).status).toBe(404);
	});

	it("upserts the same login and rejects missing scopes", async () => {
		stubUser("octocat", "repo");
		const e = env();
		const missing = await postAccount(e);
		expect(missing.status).toBe(400);
		expect(await missing.json()).toMatchObject({
			error: { code: "scopes_missing", message: "缺少权限：read:org、read:user、notifications" },
		});
		stubUser("octocat");
		expect((await postAccount(e)).status).toBe(201);
		expect((await postAccount(e)).status).toBe(201);
		stubUser("hubber");
		const third = await postAccount(e);
		expect(third.status).toBe(201);
		expect(((await third.json()) as { is_active: boolean }).is_active).toBe(false);
	});

	it("retries an insert conflict and then fails", async () => {
		stubUser();
		const raw = sqliteFixture(true);
		let blows = 1;
		const e = env({
			prepare: (sql: string) => raw.prepare(sql),
			batch: async (statements: D1PreparedStatement[]) => {
				const out = await raw.batch(statements);
				if (blows-- > 0) throw new Error("conflict");
				return out;
			},
		} as unknown as D1Database);
		expect((await postAccount(e)).status).toBe(201);
		const empty = sqliteFixture(true);
		const e2 = env({
			prepare: (sql: string) => empty.prepare(sql),
			batch: async () => {
				throw new Error("conflict");
			},
		} as unknown as D1Database);
		expect((await postAccount(e2)).status).toBe(500);
	});

	it("retries a different-login active-account race as inactive", async () => {
		stubUser();
		const raw = sqliteFixture(true);
		await seedAccount(raw, {
			id: "hub1",
			login: "hub",
			ciphertext: "{}",
			last4: "hub1",
			scopes: "repo",
			at: "t",
		});
		let counts = 0;
		const e = env({
			prepare(sql: string) {
				const stmt = raw.prepare(sql);
				if (sql.replace(/\s+/g, " ").startsWith("SELECT COUNT(*)")) {
					return {
						bind: () => this,
						first: async () => ({ n: ++counts === 1 ? 0 : 1 }),
						all: async () => stmt.all(),
						run: async () => stmt.run(),
					};
				}
				return stmt;
			},
			batch: (statements: D1PreparedStatement[]) => raw.batch(statements),
		} as unknown as D1Database);
		const created = await postAccount(e);
		expect(created.status).toBe(201);
		expect(((await created.json()) as { is_active: boolean }).is_active).toBe(false);
	});

	it("rejects a missing encryption key", async () => {
		stubUser();
		expect((await postAccount({ ...env(), TOKEN_ENCRYPTION_KEY_CURRENT: "nope" })).status).toBe(
			500,
		);
	});
});
