import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
/** Real SQLite adapter for D1 transaction/concurrency unit tests. No remote resources. */
export function sqliteFixture(marker = false): D1Database {
	const db = new DatabaseSync(":memory:");
	db.exec("PRAGMA foreign_keys=ON");
	const runners = new WeakMap<D1PreparedStatement, () => D1Result>();
	db.exec(readFileSync("apps/web/src/server/lib/db/schema.sql", "utf8"));
	if (marker) {
		db.exec(
			"CREATE TABLE _test_marker (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO _test_marker (key, value) VALUES ('env', 'test');",
		);
	}
	function statement(sql: string, values: SQLInputValue[] = []): D1PreparedStatement {
		const run = () => db.prepare(sql);
		const execute = () => {
			const query = run();
			return {
				success: true,
				results: query.columns().length ? query.all(...values) : [],
				meta: { changes: query.columns().length ? 0 : Number(query.run(...values).changes) },
			} as unknown as D1Result;
		};
		const prepared = {
			bind: (...v: unknown[]) => statement(sql, v as SQLInputValue[]),
			first: async (col?: string) => {
				const row = run().get(...values) as Record<string, unknown> | undefined;
				return !row ? null : col ? (row[col] ?? null) : row;
			},
			all: async () => ({ success: true, results: run().all(...values), meta: {} }),
			run: async () => execute(),
		} as unknown as D1PreparedStatement;
		runners.set(prepared, execute);
		return prepared;
	}
	return {
		prepare: (sql: string) => statement(sql),
		batch: async (stmts: D1PreparedStatement[]) => {
			db.exec("BEGIN");
			try {
				const result = [];
				for (const stmt of stmts) {
					const run = runners.get(stmt);
					if (!run) throw new Error("foreign statement");
					result.push(run());
				}
				db.exec("COMMIT");
				return result;
			} catch (e) {
				db.exec("ROLLBACK");
				throw e;
			}
		},
	} as unknown as D1Database;
}
