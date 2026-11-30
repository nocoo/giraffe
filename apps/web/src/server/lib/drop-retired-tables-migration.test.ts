import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";

const migration = readFileSync("migrations/0032_drop_retired_tables.sql", "utf8");
const schema = readFileSync("apps/web/src/server/lib/db/schema.sql", "utf8");

const RETIRED_TABLES = [
	"ai_provider_options",
	"ai_review_attempts",
	"ai_reviews",
	"ai_settings",
	"activity_pages",
	"activity_publications",
	"activity_commit_ledger",
	"activity_commit_heads",
	"factory_resources",
	"factory_run_journal",
	"factory_version_refs",
	"factory_repo_versions",
	"factory_repo_state",
	"factory_state",
	"factory_storage",
	"factory_budget",
	"factory_runs",
	"catalog_displaced_state",
	"catalog_changes",
	"catalog_unconfirmed",
	"catalog_repositories",
	"catalog_state",
	"catalog_refresh_schedules",
	"refresh_schedule_times",
	"refresh_schedules",
	"repo_statistics",
	"snapshot_days",
	"snapshots",
] as const;

const ACTIVE_TABLES = [
	"accounts",
	"agent_resources",
	"api_authorization_codes",
	"api_tokens",
	"dashboard_warm_responses",
	"refresh_accounts",
	"refresh_catalog",
	"refresh_day_observations",
	"refresh_items",
	"refresh_publications",
	"refresh_repository_publications",
	"refresh_resources",
	"refresh_runs",
	"refresh_snapshots",
	"repo_agent_state",
	"repo_meta",
	"repo_stars",
] as const;

it("drops all 28 retired Phase 1 tables while preserving active tables and data", () => {
	expect(schema.endsWith(migration)).toBe(true);
	const preSchema = schema.slice(0, schema.lastIndexOf(migration));
	const db = new DatabaseSync(":memory:");
	try {
		db.exec("PRAGMA foreign_keys=ON");
		db.exec(preSchema);
		db.exec(`
			INSERT INTO accounts(id,login,token_ciphertext,token_last4,is_active,created_at,updated_at)
			VALUES('acc1','nocoo','cipher','1234',1,'2026-09-01T00:00:00.000Z','2026-09-01T00:00:00.000Z');
			INSERT INTO snapshots(account_id,kind,payload,fetched_at)
			VALUES('acc1','repos','{"repos":[]}','2026-09-01T00:00:00.000Z');
			INSERT INTO factory_runs(id,account_id,request_key,status,payload,next_at,created_at,updated_at)
			VALUES('fr1','acc1','k1','completed','{}','t','t','t');
			INSERT INTO factory_resources(run_id,repo,stream,payload)
			VALUES('fr1','nocoo/app','commits','{}');
			INSERT INTO activity_publications(account_id,run_id,until_at,fetched_at,payload,content_version)
			VALUES('acc1','fr1','t','t','{}','v1');
			INSERT INTO activity_pages(account_id,run_id,page,payload)
			VALUES('acc1','fr1',0,'[]');
			INSERT INTO ai_settings(kind,api_key_ciphertext,key_version,model,base_url,sdk_type,auth_type,updated_at)
			VALUES('summary','cipher',1,'m','https://example.test','openai','apiKey','t');
			INSERT INTO ai_reviews(account_id,repo,job_id,source_version,source_at,stage,next_at)
			VALUES('acc1','nocoo/app','job1','v1','t','complete','t');
			INSERT INTO ai_review_attempts(job_id,stage,attempt,source_version,error,diagnostic,recorded_at)
			VALUES('job1','summary',1,'v1','e','d','t');
			INSERT INTO refresh_snapshots(account_id,kind,payload,fetched_at)
			VALUES('acc1','repos','{"repos":[]}','2026-11-30T00:00:00.000Z');
			INSERT INTO repo_stars(account_id,repo,starred,source,updated_at)
			VALUES('acc1','nocoo/app',1,'owner','2026-11-30T00:00:00.000Z');
			INSERT INTO dashboard_warm_responses(account_id,cache_key,data_version,etag,body,updated_at)
			VALUES('acc1','browser:/api/repos?scope=all','v1','"e1"','{}','2026-11-30T00:00:00.000Z');
		`);

		db.exec(migration);
		db.exec(migration);

		const tables = (
			db
				.prepare(
					"SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
				)
				.all() as { name: string }[]
		).map((row) => row.name);
		expect(tables).toEqual([...ACTIVE_TABLES]);
		for (const retired of RETIRED_TABLES) {
			expect(tables).not.toContain(retired);
		}

		const triggers = (
			db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' ORDER BY name").all() as {
				name: string;
			}[]
		).map((row) => row.name);
		expect(triggers).toEqual([
			"refresh_run_modern_payload_insert",
			"refresh_run_modern_payload_update",
			"refresh_run_no_terminal_revive",
		]);

		expect(db.prepare("SELECT id, login FROM accounts").all()).toEqual([
			{ id: "acc1", login: "nocoo" },
		]);
		expect(db.prepare("SELECT kind FROM refresh_snapshots").all()).toEqual([{ kind: "repos" }]);
		expect(db.prepare("SELECT repo FROM repo_stars").all()).toEqual([{ repo: "nocoo/app" }]);
		expect(db.prepare("SELECT cache_key FROM dashboard_warm_responses").all()).toEqual([
			{ cache_key: "browser:/api/repos?scope=all" },
		]);
	} finally {
		db.close();
	}
});
