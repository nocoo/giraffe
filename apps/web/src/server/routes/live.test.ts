import { describe, expect, it, spyOn } from "bun:test";
import { sqliteFixture } from "../../../../../tests/fixtures/sqlite";
import { APP_VERSION } from "../../lib/version";
import type { Env } from "../env";
import { createDb } from "../lib/db/d1";
import { liveResponse } from "./live";

describe("liveResponse", () => {
	it("checks D1 while keeping the test marker optional and sets required headers", async () => {
		const logSpy = spyOn(console, "log").mockImplementation(() => {});
		const infoSpy = spyOn(console, "info").mockImplementation(() => {});
		const errSpy = spyOn(console, "error").mockImplementation(() => {});
		try {
			const env = {
				DB: sqliteFixture(true),
				ASSETS: { fetch: () => Promise.reject(new Error("no")) } as unknown as Fetcher,
				TOKEN_ENCRYPTION_KEY_CURRENT: "1",
				ENVIRONMENT: "development",
			} satisfies Env;
			const res = await liveResponse(env, createDb(env.DB));
			expect(res.status).toBe(200);
			expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
			expect(res.headers.get("cache-control")).toBe("no-store");
			expect(res.headers.get("x-robots-tag")).toBe("noindex");
			expect(res.headers.get("x-content-type-options")).toBe("nosniff");
			expect(await res.json()).toEqual({
				status: "ok",
				name: "giraffe",
				version: APP_VERSION,
				environment: "development",
				d1_marker: "test",
				database: { connected: true },
				checks: { db: "ok" },
			});
			expect(logSpy).not.toHaveBeenCalled();
			expect(infoSpy).not.toHaveBeenCalled();
			const empty = await liveResponse(env, createDb(sqliteFixture(false)));
			expect(empty.status).toBe(200);
			expect(await empty.json()).toMatchObject({
				status: "ok",
				database: { connected: true },
				checks: { db: "ok" },
				d1_marker: null,
			});
			const missingMarkerDb = createDb(sqliteFixture(false));
			const prepare = missingMarkerDb.prepare;
			missingMarkerDb.prepare = (sql) => {
				if (sql.includes("_test_marker")) throw new Error("no such table: _test_marker");
				return prepare(sql);
			};
			const missingMarker = await liveResponse(env, missingMarkerDb);
			expect(missingMarker.status).toBe(200);
			expect(await missingMarker.json()).toMatchObject({
				status: "ok",
				database: { connected: true },
				checks: { db: "ok" },
				d1_marker: null,
			});
			const throwing = {
				statements: 0,
				prepare: () => {
					throw new Error("private D1 diagnostic");
				},
				batch: async () => [],
			};
			const failed = await liveResponse(env, throwing as unknown as ReturnType<typeof createDb>);
			expect(failed.status).toBe(503);
			expect(failed.headers.get("cache-control")).toBe("no-store");
			expect(failed.headers.get("x-robots-tag")).toBe("noindex");
			expect(failed.headers.get("x-content-type-options")).toBe("nosniff");
			const failedBody = await failed.json();
			expect(failedBody).toEqual({
				status: "down",
				name: "giraffe",
				version: APP_VERSION,
				environment: "development",
				database: { connected: false },
				checks: { db: "error" },
				d1_marker: null,
			});
			expect(JSON.stringify(failedBody)).not.toContain("private D1 diagnostic");
			expect(errSpy).toHaveBeenCalledWith("live_check_db_failed", "private D1 diagnostic");
		} finally {
			logSpy.mockRestore();
			infoSpy.mockRestore();
			errSpy.mockRestore();
		}
	});

	it("skips _test_marker queries in production mode", async () => {
		const env = {
			DB: sqliteFixture(true),
			ASSETS: { fetch: () => Promise.reject(new Error("no")) } as unknown as Fetcher,
			TOKEN_ENCRYPTION_KEY_CURRENT: "1",
		} satisfies Env;
		const queries: string[] = [];
		const db = createDb(env.DB);
		const prepare = db.prepare;
		db.prepare = (sql) => {
			queries.push(sql);
			return prepare(sql);
		};
		const res = await liveResponse(env, db);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			status: "ok",
			name: "giraffe",
			version: APP_VERSION,
			environment: "production",
			database: { connected: true },
			checks: { db: "ok" },
			d1_marker: null,
		});
		expect(queries).toEqual(["SELECT 1 AS ok"]);
	});

	it("returns 503 when DB binding is missing", async () => {
		const errSpy = spyOn(console, "error").mockImplementation(() => {});
		try {
			const env = {
				DB: undefined as unknown as D1Database,
				ASSETS: { fetch: () => Promise.reject(new Error("no")) } as unknown as Fetcher,
				TOKEN_ENCRYPTION_KEY_CURRENT: "1",
			} satisfies Env;
			const res = await liveResponse(env, undefined);
			expect(res.status).toBe(503);
			expect(await res.json()).toMatchObject({
				status: "down",
				database: { connected: false },
				checks: { db: "error" },
			});
			expect(errSpy).toHaveBeenCalledWith("live_check_missing_binding", "DB");
		} finally {
			errSpy.mockRestore();
		}
	});

	it("returns 503 when D1 probe exceeds deadline", async () => {
		const errSpy = spyOn(console, "error").mockImplementation(() => {});
		try {
			const env = {
				DB: sqliteFixture(false),
				ASSETS: { fetch: () => Promise.reject(new Error("no")) } as unknown as Fetcher,
				TOKEN_ENCRYPTION_KEY_CURRENT: "1",
			} satisfies Env;
			const slowDb = {
				statements: 0,
				prepare: () => ({ first: () => new Promise(() => {}) }),
				batch: async () => [],
			};
			const res = await liveResponse(env, slowDb as unknown as ReturnType<typeof createDb>, 20);
			expect(res.status).toBe(503);
			expect(await res.json()).toMatchObject({
				status: "down",
				checks: { db: "error" },
			});
			expect(errSpy).toHaveBeenCalledWith("live_check_db_failed", "live_timeout");
			const zero = await liveResponse(env, slowDb as unknown as ReturnType<typeof createDb>, 0);
			expect(zero.status).toBe(503);
		} finally {
			errSpy.mockRestore();
		}
	});

	it.each([null, { ok: 0 }])("rejects an invalid D1 probe result: %s", async (row) => {
		const errSpy = spyOn(console, "error").mockImplementation(() => {});
		try {
			const env = {
				DB: sqliteFixture(false),
				ASSETS: { fetch: () => Promise.reject(new Error("no")) } as unknown as Fetcher,
				TOKEN_ENCRYPTION_KEY_CURRENT: "1",
				ENVIRONMENT: "development",
			} satisfies Env;
			const db = {
				statements: 0,
				prepare: () => ({ first: async () => row }),
				batch: async () => [],
			};
			const response = await liveResponse(env, db as unknown as ReturnType<typeof createDb>);
			expect(response.status).toBe(503);
			expect(await response.json()).toMatchObject({
				status: "down",
				database: { connected: false },
				checks: { db: "error" },
			});
		} finally {
			errSpy.mockRestore();
		}
	});
});
