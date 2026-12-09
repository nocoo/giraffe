import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";

const DROP_RETIRED_MIGRATION = "0032_drop_retired_tables.sql";
const backup = process.argv[2];
if (!backup)
	throw new Error("Usage: bun scripts/verify-factory-migration.ts <local D1 SQL export>");
const db = new Database(":memory:");
try {
	db.exec(readFileSync(backup, "utf8"));
	db.exec("PRAGMA foreign_keys=ON");
	const accountColumns = (db.query("PRAGMA table_info(accounts)").all() as { name: string }[])
		.map(({ name }) => `"${name}"`)
		.join(",");
	const digest = () => ({
		accounts: createHash("sha256")
			.update(JSON.stringify(db.query(`SELECT ${accountColumns} FROM accounts ORDER BY 1,2`).all()))
			.digest("hex"),
	});
	const before = digest();
	const migrations = readdirSync("migrations")
		.filter((name) => name.endsWith(".sql"))
		.sort()
		.map((name) => ({ name, sql: readFileSync(`migrations/${name}`, "utf8") }));
	const objectsOf = (target: Database) =>
		target
			.query(
				"SELECT type, name, tbl_name FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type, name",
			)
			.all();
	const canonical = new Database(":memory:");
	const replayed = new Database(":memory:");
	try {
		canonical.exec(readFileSync("apps/web/src/server/lib/db/schema.sql", "utf8"));
		replayed.exec(`
			CREATE TABLE accounts (id TEXT PRIMARY KEY, login TEXT NOT NULL, avatar_url TEXT NOT NULL DEFAULT '', token_ciphertext TEXT NOT NULL, token_last4 TEXT NOT NULL, key_version INTEGER NOT NULL DEFAULT 1, scopes TEXT NOT NULL DEFAULT '', capabilities TEXT NOT NULL DEFAULT '{}', is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_used_at TEXT);
			CREATE UNIQUE INDEX accounts_login ON accounts (login);
			CREATE UNIQUE INDEX accounts_one_active ON accounts (is_active) WHERE is_active = 1;
			CREATE TABLE snapshots (account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, kind TEXT NOT NULL, payload TEXT NOT NULL, fetched_at TEXT NOT NULL, PRIMARY KEY (account_id, kind));
			CREATE TABLE snapshot_days (account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, day TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY (account_id, day));
		`);
		for (const { sql } of migrations) replayed.exec(sql);
		if (JSON.stringify(objectsOf(canonical)) !== JSON.stringify(objectsOf(replayed)))
			throw new Error("Initial schema and migration disagree");
	} finally {
		canonical.close();
		replayed.close();
	}
	const retiredTablesDropped = () =>
		Boolean(
			db
				.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='dashboard_warm_responses'")
				.get(),
		) && !db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='snapshots'").get();
	for (let pass = 0; pass < 2; pass++) {
		const skipLegacy = retiredTablesDropped();
		for (const { name, sql } of migrations) {
			if (skipLegacy && name <= DROP_RETIRED_MIGRATION) continue;
			if (name === "0014_source_content.sql") {
				const migrated = ["snapshots", "factory_resources"].map((table) =>
					Boolean(
						db.query(`SELECT 1 FROM pragma_table_info('${table}') WHERE name='content_meta'`).get(),
					),
				);
				if (migrated.every(Boolean)) continue;
				if (migrated.some(Boolean)) throw new Error("Partial source content migration");
			}
			if (name === "0017_star_provenance.sql") {
				const migrated = ["starred", "source", "updated_at", "reason"].map((column) =>
					Boolean(
						db.query("SELECT 1 FROM pragma_table_info('repo_stars') WHERE name=?").get(column),
					),
				);
				if (migrated.every(Boolean)) continue;
				if (migrated.some(Boolean)) throw new Error("Partial star provenance migration");
			}
			if (name === "0020_catalog_identity_safety.sql") {
				const tables = ["catalog_displaced_state", "catalog_unconfirmed"];
				const column = db
					.query(
						"SELECT 1 FROM pragma_table_info('catalog_repositories') WHERE name='name_current' AND type='INTEGER' AND \"notnull\"=1 AND dflt_value='1'",
					)
					.get();
				const present = tables.map((table) =>
					Boolean(db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)),
				);
				if (column || present.some(Boolean)) continue;
			}
			db.exec(sql);
		}
	}
	const required = [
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
	];
	for (const table of required)
		if (!db.query("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table))
			throw new Error(`Missing active table: ${table}`);
	for (const retired of ["snapshots", "factory_resources", "factory_runs", "activity_publications"])
		if (db.query("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(retired))
			throw new Error(`Retired table still present: ${retired}`);
	if (db.query("PRAGMA foreign_key_check").all().length) throw new Error("Foreign-key violations");
	for (const column of ["starred", "source", "updated_at", "reason"])
		if (!db.query("SELECT 1 FROM pragma_table_info('repo_stars') WHERE name=?").get(column))
			throw new Error("Star provenance column missing");
	db.exec("SAVEPOINT factory_probe");
	const probe = crypto.randomUUID();
	db.query(
		"INSERT INTO accounts(id,login,token_ciphertext,token_last4,created_at,updated_at) VALUES(?,?, 'noncredential','fake','2000','2000')",
	).run(probe, probe);
	db.query(
		"INSERT INTO refresh_snapshots(account_id,kind,payload,fetched_at) VALUES(?,?,'{\"repos\":[]}','2000')",
	).run(probe, "repos");
	if (db.query("PRAGMA foreign_key_check").all().length)
		throw new Error("Operational foreign keys failed");
	db.exec("ROLLBACK TO factory_probe; RELEASE factory_probe");
	const after = digest();
	if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error("Account data changed");
	const integrity = db.query("PRAGMA integrity_check").get();
	if (JSON.stringify(integrity) !== '{"integrity_check":"ok"}')
		throw new Error("Database integrity check failed");
	console.log(
		JSON.stringify(
			{
				applied: 2,
				legacyTablesUnchanged: true,
				operationalProbe: true,
				rollbackVerified: true,
				integrity,
				hashes: after,
			},
			null,
			2,
		),
	);
} finally {
	db.close();
}
