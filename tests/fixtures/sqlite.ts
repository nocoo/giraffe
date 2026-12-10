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

export type SeedAccountOptions = {
	id?: string;
	login?: string;
	avatarUrl?: string;
	ciphertext?: string;
	last4?: string;
	scopes?: string;
	capabilities?: string;
	isActive?: boolean;
	at?: string;
	lastUsedAt?: string | null;
};

export async function seedAccount(
	db: Pick<D1Database, "prepare">,
	opts: SeedAccountOptions = {},
): Promise<string> {
	const id = opts.id ?? "a";
	const at = opts.at ?? "2026-10-22T00:00:00.000Z";
	await db
		.prepare(
			"INSERT INTO accounts(id,login,avatar_url,token_ciphertext,token_last4,key_version,scopes,capabilities,is_active,created_at,updated_at,last_used_at) VALUES(?,?,?,?,?,1,?,?,?,?,?,?)",
		)
		.bind(
			id,
			opts.login ?? "owner",
			opts.avatarUrl ?? "",
			opts.ciphertext ?? "encrypted",
			opts.last4 ?? "fake",
			opts.scopes ?? "",
			opts.capabilities ?? "{}",
			opts.isActive === false ? 0 : 1,
			at,
			at,
			opts.lastUsedAt ?? null,
		)
		.run();
	return id;
}

export async function seedStars(
	db: D1Database,
	accountId: string,
	repos: string[],
	source: "owner" | "agent" = "owner",
): Promise<void> {
	for (const repo of repos) {
		await db
			.prepare("INSERT INTO repo_stars(account_id,repo,source) VALUES(?,?,?)")
			.bind(accountId, repo, source)
			.run();
	}
}

export type DbInterceptHooks = {
	onPrepare?: (sql: string) => void;
	onBind?: (sql: string, values: unknown[]) => void;
	onExecute?: (sqls: string[], op: "first" | "all" | "run" | "batch") => void;
};

export function interceptDb(raw: D1Database, hooks: DbInterceptHooks = {}): D1Database {
	const originals = new WeakMap<
		D1PreparedStatement,
		{ sql: string; statement: D1PreparedStatement }
	>();
	const wrap = (sql: string, statement: D1PreparedStatement): D1PreparedStatement => {
		const wrapped = {
			bind: (...values: unknown[]) => {
				hooks.onBind?.(sql, values);
				return wrap(sql, statement.bind(...values));
			},
			first: async <T>(column?: string) => {
				hooks.onExecute?.([sql], "first");
				return column === undefined ? statement.first<T>() : statement.first<T>(column);
			},
			all: async <T>() => {
				hooks.onExecute?.([sql], "all");
				return statement.all<T>();
			},
			run: async () => {
				hooks.onExecute?.([sql], "run");
				return statement.run();
			},
		} as unknown as D1PreparedStatement;
		originals.set(wrapped, { sql, statement });
		return wrapped;
	};
	return {
		prepare: (sql: string) => {
			hooks.onPrepare?.(sql);
			return wrap(sql, raw.prepare(sql));
		},
		batch: async <T>(statements: D1PreparedStatement[]) => {
			const entries = statements.map((stmt) => {
				const entry = originals.get(stmt);
				if (!entry) throw new Error("foreign statement");
				return entry;
			});
			hooks.onExecute?.(
				entries.map((entry) => entry.sql),
				"batch",
			);
			return raw.batch<T>(entries.map((entry) => entry.statement));
		},
	} as unknown as D1Database;
}
