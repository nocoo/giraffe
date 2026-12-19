import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "bun:test";

const BASE_DDL = `
CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  login TEXT NOT NULL,
  avatar_url TEXT NOT NULL DEFAULT '',
  token_ciphertext TEXT NOT NULL,
  token_last4 TEXT NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1,
  scopes TEXT NOT NULL DEFAULT '',
  capabilities TEXT NOT NULL DEFAULT '{}',
  is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_used_at TEXT
);
CREATE UNIQUE INDEX accounts_login ON accounts (login);
CREATE UNIQUE INDEX accounts_one_active ON accounts (is_active) WHERE is_active = 1;
CREATE TABLE snapshots (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (account_id, kind)
);
CREATE TABLE snapshot_days (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (account_id, day)
);
`;

function introspect(db: DatabaseSync) {
	const objects = db
		.prepare(
			"SELECT type, name, tbl_name FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type, name",
		)
		.all() as { type: string; name: string; tbl_name: string }[];
	const columns = Object.fromEntries(
		objects
			.filter((o) => o.type === "table")
			.map((o) => [
				o.name,
				(
					db.prepare(`PRAGMA table_info(${JSON.stringify(o.name)})`).all() as {
						name: string;
						type: string;
						notnull: number;
						pk: number;
					}[]
				).map(({ name, type, notnull, pk }) => ({ name, type, notnull, pk })),
			]),
	);
	return { objects, columns };
}

describe("canonical schema.sql", () => {
	it("matches replaying migrations/0001..latest structurally and drops all retired tables", () => {
		const canonical = new DatabaseSync(":memory:");
		const replayed = new DatabaseSync(":memory:");
		try {
			canonical.exec(readFileSync("apps/web/src/server/lib/db/schema.sql", "utf8"));
			replayed.exec(BASE_DDL);
			for (const file of readdirSync("migrations")
				.filter((name) => name.endsWith(".sql"))
				.sort()) {
				replayed.exec(readFileSync(`migrations/${file}`, "utf8"));
			}
			expect(introspect(canonical)).toEqual(introspect(replayed));
			const tables = introspect(canonical)
				.objects.filter((o) => o.type === "table")
				.map((o) => o.name);
			expect(tables).not.toContain("snapshots");
			expect(tables).not.toContain("factory_runs");
			expect(tables).not.toContain("ai_reviews");
			expect(tables).not.toContain("catalog_repositories");
			expect(tables).not.toContain("api_authorization_codes");
			expect(tables).not.toContain("dashboard_warm_responses");
			expect(tables).not.toContain("refresh_publications");
		} finally {
			canonical.close();
			replayed.close();
		}
	});

	it("enforces foreign keys and refresh_runs write-fence triggers", () => {
		const db = new DatabaseSync(":memory:");
		try {
			db.exec("PRAGMA foreign_keys=ON");
			db.exec(readFileSync("apps/web/src/server/lib/db/schema.sql", "utf8"));
			db.exec(
				"INSERT INTO accounts(id,login,token_ciphertext,token_last4,created_at,updated_at) VALUES('a','octo','c','1234','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')",
			);
			expect(() =>
				db.exec(
					"INSERT INTO refresh_runs(id,account_id,status,trigger,payload,created_at,updated_at) VALUES('r1','a','running','manual','{}','2026-01-01','2026-01-01')",
				),
			).toThrow("refresh_schema_cutover");
			const payload = JSON.stringify({
				requestBreakdown: { a: { graphql: 0, rest: 0 }, b: { graphql: 0, rest: 0 } },
				partialReasons: [],
				cancelRequested: false,
			});
			db.prepare(
				"INSERT INTO refresh_runs(id,account_id,status,trigger,payload,created_at,updated_at) VALUES('r1','a','completed','manual',?,'2026-01-01','2026-01-01')",
			).run(payload);
			expect(() =>
				db
					.prepare("UPDATE refresh_runs SET status='running', writer_revision=1 WHERE id='r1'")
					.run(),
			).toThrow("refresh_terminal_run");
		} finally {
			db.close();
		}
	});
});
