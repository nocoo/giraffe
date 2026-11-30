import { expect, it, vi } from "vitest";
import { factoryFixture } from "../../../../../tests/fixtures/factory-snapshot";
import { savedObservationStmts } from "../../../../../tests/fixtures/refresh";
import { sqliteFixture } from "../../../../../tests/fixtures/sqlite";
import * as builders from "./dashboard-builders";
import * as dataVersion from "./dashboard-data-version";
import { warmDashboardResponsesAfterPublishSafely } from "./dashboard-warm";
import * as warmRun from "./dashboard-warm-run";
import { createDb } from "./db/d1";

async function seed(db: ReturnType<typeof createDb>, account = "a") {
	await db.batch(
		await savedObservationStmts(
			db,
			account,
			"factory",
			factoryFixture(),
			"2026-10-22T00:00:00.000Z",
		),
	);
	await db.batch(
		await savedObservationStmts(
			db,
			account,
			"repos",
			{
				repos: factoryFixture().repos.map((repo) => ({
					id: repo.id,
					name_with_owner: repo.name,
				})),
			},
			"2026-10-22T00:00:00.000Z",
		),
	);
}

it("warmDashboardResponsesAfterPublishSafely absorbs warm failures", async () => {
	const raw = sqliteFixture();
	await raw
		.prepare(
			"INSERT INTO accounts(id,login,token_ciphertext,token_last4,is_active,created_at,updated_at) VALUES('a','nocoo','fake','fake',1,'2026-10-22','2026-10-22')",
		)
		.run();
	const db = createDb(raw);
	await seed(db);
	const warmSpy = vi
		.spyOn(warmRun, "warmDashboardResponsesAfterPublish")
		.mockRejectedValue(new Error("warm failed"));
	const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
	try {
		await expect(warmDashboardResponsesAfterPublishSafely(db, "a")).resolves.toBeUndefined();
		expect(warmSpy).toHaveBeenCalledWith(db, "a");
		expect(
			warnSpy.mock.calls.some(([message]) =>
				String(message).includes("dashboard warm after publish failed for a"),
			),
		).toBe(true);
	} finally {
		warmSpy.mockRestore();
		warnSpy.mockRestore();
	}
});

it("deduplicates activity builds and version queries during warm-up", async () => {
	const raw = sqliteFixture();
	await raw
		.prepare(
			"INSERT INTO accounts(id,login,token_ciphertext,token_last4,is_active,created_at,updated_at) VALUES('a','nocoo','fake','fake',1,'2026-10-22','2026-10-22')",
		)
		.run();
	const db = createDb(raw, undefined, 10_000);
	await seed(db);
	const activitySpy = vi
		.spyOn(builders, "buildBrowserActivity")
		.mockResolvedValue({ response: { ok: true }, stored: { ok: true } } as never);
	const versionSpy = vi.spyOn(dataVersion, "accountObservationDataVersion");
	try {
		await warmRun.warmDashboardResponsesAfterPublish(db, "a");
		expect(activitySpy).toHaveBeenCalledTimes(1);
		expect(versionSpy).toHaveBeenCalledTimes(10);
		const keys = (
			await raw
				.prepare(
					"SELECT cache_key FROM dashboard_warm_responses WHERE account_id='a' ORDER BY cache_key",
				)
				.all<{ cache_key: string }>()
		).results.map((row) => row.cache_key);
		expect(keys).toContain("browser:/api/activity?");
		expect(keys).toContain("machine:/accounts/activity?");
	} finally {
		activitySpy.mockRestore();
		versionSpy.mockRestore();
	}
});

it("activityDataVersion tracks publication and repo freshness without scanning refresh_items or refresh_resources", async () => {
	const raw = sqliteFixture();
	await raw
		.prepare(
			"INSERT INTO accounts(id,login,token_ciphertext,token_last4,is_active,created_at,updated_at) VALUES('a','nocoo','fake','fake',1,'2026-10-22','2026-10-22')",
		)
		.run();
	const db = createDb(raw);
	await seed(db);
	const executed: string[] = [];
	const traced = createDb({
		prepare: (sql: string) => {
			executed.push(sql);
			return raw.prepare(sql);
		},
		batch: (stmts: D1PreparedStatement[]) => raw.batch(stmts),
		dump: () => raw.dump(),
		exec: (sql: string) => raw.exec(sql),
	} as unknown as D1Database);
	const v1 = await dataVersion.activityDataVersion(traced, "a", "");
	expect(executed.some((sql) => /\brefresh_items\b|\brefresh_resources\b/.test(sql))).toBe(false);
	await raw
		.prepare(
			"INSERT INTO refresh_repository_publications(account_id,repo_id,payload,fetched_at) VALUES('a','R_1','{}','2026-10-23T00:00:00.000Z')",
		)
		.run();
	const v2 = await dataVersion.activityDataVersion(db, "a", "");
	expect(v2).not.toBe(v1);
});
