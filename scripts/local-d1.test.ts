import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import { ensureLocalSchema } from "./local-d1";

const LEGACY_BASE = `
CREATE TABLE accounts (id TEXT PRIMARY KEY, login TEXT NOT NULL, avatar_url TEXT NOT NULL DEFAULT '', token_ciphertext TEXT NOT NULL, token_last4 TEXT NOT NULL, key_version INTEGER NOT NULL DEFAULT 1, scopes TEXT NOT NULL DEFAULT '', capabilities TEXT NOT NULL DEFAULT '{}', is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_used_at TEXT);
CREATE UNIQUE INDEX accounts_login ON accounts (login);
CREATE UNIQUE INDEX accounts_one_active ON accounts (is_active) WHERE is_active = 1;
CREATE TABLE snapshots (account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, kind TEXT NOT NULL, payload TEXT NOT NULL, fetched_at TEXT NOT NULL, PRIMARY KEY (account_id, kind));
CREATE TABLE snapshot_days (account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, day TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY (account_id, day));
`;

function applyMigrationsBefore(db: DatabaseSync, before: string) {
	db.exec(LEGACY_BASE);
	for (const file of readdirSync("migrations")
		.filter((name) => name.endsWith(".sql") && name < before)
		.sort()) {
		db.exec(readFileSync(`migrations/${file}`, "utf8"));
	}
}

const execute = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ execFileSync: execute }));

it.each([false, true])("prepares active schema on startup with existing data: %s", (existing) => {
	const db = new DatabaseSync(":memory:");
	try {
		if (existing) {
			applyMigrationsBefore(db, "0007_refresh_schedules.sql");
			db.exec(`
				INSERT INTO accounts(id,login,token_ciphertext,token_last4,created_at,updated_at)
				VALUES('fixture','fixture','noncredential','fake','2000','2000');
				INSERT INTO snapshots(account_id,kind,payload,fetched_at) VALUES('fixture','repos','{"items":[]}','2000');
			`);
		}
		execute.mockImplementation((_bin: string, args: string[]) => {
			expect(args.slice(0, 4)).toEqual(["d1", "execute", "giraffe-db", "--local"]);
			const file = args.find((arg) => arg.startsWith("--file="));
			if (file) {
				db.exec(readFileSync(file.slice("--file=".length), "utf8"));
				return "";
			}
			const query = args[args.indexOf("--command") + 1];
			if (!query) throw new Error("Missing schema query");
			return JSON.stringify([{ results: db.prepare(query).all() }]);
		});
		ensureLocalSchema();
		expect(db.prepare("SELECT * FROM repo_stars").all()).toEqual([]);
		expect(
			db.prepare("SELECT name FROM pragma_table_info('repo_stars') ORDER BY cid").all(),
		).toEqual(
			["account_id", "repo", "starred", "source", "updated_at", "reason"].map((name) => ({ name })),
		);
		expect(
			db
				.prepare(
					"SELECT name FROM sqlite_master WHERE type='table' AND name IN ('snapshots','factory_resources','refresh_schedules')",
				)
				.all(),
		).toEqual([]);
		ensureLocalSchema();
		if (existing) {
			expect(db.prepare("SELECT id, login FROM accounts").all()).toEqual([
				{ id: "fixture", login: "fixture" },
			]);
		}
	} finally {
		execute.mockReset();
		db.close();
	}
});

it("rejects a partially applied star provenance migration", () => {
	const db = new DatabaseSync(":memory:");
	try {
		applyMigrationsBefore(db, "0017_star_provenance.sql");
		db.exec("ALTER TABLE repo_stars ADD COLUMN starred INTEGER NOT NULL DEFAULT 1");
		execute.mockImplementation((_bin: string, args: string[]) => {
			const file = args.find((arg) => arg.startsWith("--file="));
			if (file) {
				db.exec(readFileSync(file.slice("--file=".length), "utf8"));
				return "";
			}
			const query = args[args.indexOf("--command") + 1];
			if (!query) throw new Error("Missing schema query");
			return JSON.stringify([{ results: db.prepare(query).all() }]);
		});
		expect(() => ensureLocalSchema()).toThrow("Partial star provenance migration");
	} finally {
		execute.mockReset();
		db.close();
	}
});
