import { expect, it, vi } from "bun:test";
import { factoryFixture } from "../../../../../tests/fixtures/factory-snapshot";
import { profileDb } from "../../../../../tests/fixtures/profile-db";
import { savedObservationStmts } from "../../../../../tests/fixtures/refresh";
import { sqliteFixture } from "../../../../../tests/fixtures/sqlite";
import type { Env } from "../env";
import { createApp } from "../index";
import * as builders from "./dashboard-builders";
import { accountObservationDataVersion, activityDataVersion } from "./dashboard-data-version";
import { createDb } from "./db/d1";

async function seedFactory(db: ReturnType<typeof createDb>, account = "a") {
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

async function setupAccount() {
	const raw = sqliteFixture();
	await raw
		.prepare(
			"INSERT INTO accounts(id,login,token_ciphertext,token_last4,is_active,created_at,updated_at) VALUES('a','nocoo','fake','fake',1,'2026-10-22','2026-10-22')",
		)
		.run();
	const db = createDb(raw);
	await seedFactory(db);
	return { raw, db };
}

it("returns 304 on matching ETag without building payloads or performing GET writes", async () => {
	const { raw } = await setupAccount();
	const profile = profileDb(raw);
	const env = {
		DB: profile.raw,
		ENVIRONMENT: "development",
		GITHUB_API_BASE: "http://fixture",
	} as Env;
	const build = vi.spyOn(builders, "buildBrowserFactory");
	try {
		const first = await createApp().request("http://localhost/api/factory?scope=starred", {}, env);
		expect(first.status).toBe(200);
		expect(build).toHaveBeenCalledTimes(1);
		const etag = first.headers.get("etag");
		expect(etag).toMatch(/^"[a-f0-9]+"$/);
		expect(first.headers.get("cache-control")).toBe("private, no-cache");

		build.mockClear();
		const beforeTrips = profile.trips.length;
		const second = await createApp().request(
			"http://localhost/api/factory?scope=starred",
			{ headers: { "If-None-Match": String(etag) } },
			env,
		);
		expect(second.status).toBe(304);
		expect(second.headers.get("etag")).toBe(etag);
		expect(second.headers.get("cache-control")).toBe("private, no-cache");
		expect(build).not.toHaveBeenCalled();
		expect(profile.trips.length - beforeTrips).toBe(2);
		expect(
			profile.queries
				.slice(-5)
				.some(
					(query) => /\bpayload\b/i.test(query.sql) && !/json_|length\(payload\)/i.test(query.sql),
				),
		).toBe(false);
	} finally {
		build.mockRestore();
	}
});

it("invalidates ETag when stars, repo meta, agent state, or factory rate expiry change", async () => {
	const { raw, db } = await setupAccount();
	const env = {
		DB: raw,
		ENVIRONMENT: "development",
		GITHUB_API_BASE: "http://fixture",
	} as Env;
	const firstFactory = await createApp().request(
		"http://localhost/api/factory?scope=starred",
		{},
		env,
	);
	const factoryTag1 = firstFactory.headers.get("etag");
	await raw
		.prepare(
			"INSERT INTO repo_stars(account_id,repo,starred,source,updated_at) VALUES('a','nocoo/app',1,'owner','2026-10-23T00:00:00.000Z')",
		)
		.run();
	const secondFactory = await createApp().request(
		"http://localhost/api/factory?scope=starred",
		{ headers: { "If-None-Match": String(factoryTag1) } },
		env,
	);
	expect(secondFactory.status).toBe(200);
	expect(secondFactory.headers.get("etag")).not.toBe(factoryTag1);

	const vRepos1 = await accountObservationDataVersion(db, "a", "repos", "all");
	await raw
		.prepare(
			"INSERT INTO repo_meta(account_id,identity_key,category,category_source,updated_at) VALUES('a','R_1','app','agent','2026-10-23T00:00:00.000Z')",
		)
		.run();
	const vRepos2 = await accountObservationDataVersion(db, "a", "repos", "all");
	expect(vRepos2).not.toBe(vRepos1);

	await raw
		.prepare(
			"INSERT INTO repo_agent_state(account_id,identity_key,payload,revision,updated_at,updated_by) VALUES('a','R_1','{\"summary\":\"ok\"}',1,'2026-10-23T00:00:00.000Z','bot')",
		)
		.run();
	const vRepos3 = await accountObservationDataVersion(db, "a", "repos", "all");
	expect(vRepos3).not.toBe(vRepos2);

	const activeRate = {
		resource: "core",
		remaining: 4200,
		observedAt: new Date(Date.now() - 60_000).toISOString(),
		resetAt: new Date(Date.now() + 3_600_000).toISOString(),
	};
	await raw
		.prepare(
			"UPDATE refresh_snapshots SET payload=json_set(payload,'$.rate',json(?)) WHERE account_id='a' AND kind='factory'",
		)
		.bind(JSON.stringify(activeRate))
		.run();
	const vActiveRate = await accountObservationDataVersion(db, "a", "factory", "all");
	await raw
		.prepare(
			"UPDATE refresh_snapshots SET payload=json_set(payload,'$.rate.resetAt',?) WHERE account_id='a' AND kind='factory'",
		)
		.bind(new Date(Date.now() - 1_000).toISOString())
		.run();
	const vExpiredRate = await accountObservationDataVersion(db, "a", "factory", "all");
	expect(vExpiredRate).not.toBe(vActiveRate);
});

it("handles If-None-Match wildcard properly on present and missing snapshots", async () => {
	const { raw } = await setupAccount();
	const env = {
		DB: raw,
		ENVIRONMENT: "development",
		GITHUB_API_BASE: "http://fixture",
	} as Env;
	const present = await createApp().request(
		"http://localhost/api/factory",
		{ headers: { "If-None-Match": "*" } },
		env,
	);
	expect(present.status).toBe(304);
	expect(present.headers.get("etag")).toMatch(/^"[a-f0-9]+"$/);

	await raw.prepare("DELETE FROM refresh_snapshots WHERE kind='factory'").run();
	const missing = await createApp().request(
		"http://localhost/api/factory",
		{ headers: { "If-None-Match": "*" } },
		env,
	);
	expect(missing.status).toBe(409);
	expect(missing.headers.get("etag")).toBeNull();
});

it("activityDataVersion tracks publication and repo freshness without scanning refresh_items or refresh_resources", async () => {
	const { raw, db } = await setupAccount();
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
	const v1 = await activityDataVersion(traced, "a", "");
	expect(executed.some((sql) => /\brefresh_items\b|\brefresh_resources\b/.test(sql))).toBe(false);
	await raw
		.prepare(
			"INSERT INTO refresh_repository_publications(account_id,repo_id,payload,fetched_at) VALUES('a','R_1','{}','2026-10-23T00:00:00.000Z')",
		)
		.run();
	const v2 = await activityDataVersion(db, "a", "");
	expect(v2).not.toBe(v1);
});
