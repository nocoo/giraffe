import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const webDir = join(root, "apps/web");
const cfBin = join(root, "node_modules/.bin/cf");
const schema = join(root, "apps/web/src/server/lib/db/schema.sql");
export const GIRAFFE_D1_ID = "02138e3b-9b18-48b3-95b3-fa8bccd8faa8";

type RawD1Statement = {
	results?: {
		columns?: string[];
		rows?: unknown[][];
	};
};

function d1Raw(sql: string): Record<string, unknown>[] {
	const stdout = execFileSync(cfBin, ["d1", "raw", GIRAFFE_D1_ID, "--local", "--sql", sql], {
		cwd: webDir,
		encoding: "utf8",
	});
	const start = stdout.indexOf("[");
	if (start < 0) return [];
	const parsed = JSON.parse(stdout.slice(start)) as RawD1Statement[];
	const first = parsed[0]?.results;
	const columns = first?.columns ?? [];
	const rows = first?.rows ?? [];
	return rows.map((row) =>
		Object.fromEntries(columns.map((column, index) => [column, row[index]])),
	);
}

function d1File(filePath: string): void {
	d1Raw(readFileSync(filePath, "utf8"));
}

const DROP_RETIRED_MIGRATION = "0032_drop_retired_tables.sql";

function ensureBaseSchema(): boolean {
	const rows = d1Raw("SELECT name FROM sqlite_master WHERE type='table' AND name='accounts'");
	if (!rows.some((row) => row.name === "accounts")) {
		d1File(schema);
		return true;
	}
	return false;
}

function retiredTablesDropped(): boolean {
	const rows = d1Raw(
		"SELECT name FROM sqlite_master WHERE type='table' AND name IN ('snapshots','refresh_snapshots')",
	);
	const names = new Set(rows.map((row) => String(row.name ?? "")));
	return names.has("refresh_snapshots") && !names.has("snapshots");
}

export function ensureLocalSchema(): void {
	if (ensureBaseSchema()) return;
	const skipLegacy = retiredTablesDropped();
	const migrations = join(root, "migrations");
	for (const file of readdirSync(migrations)
		.filter((name) => name.endsWith(".sql"))
		.sort()) {
		if (skipLegacy && file <= DROP_RETIRED_MIGRATION) continue;
		if (file === "0014_source_content.sql") {
			const rows = d1Raw(
				"SELECT COUNT(*) AS migrated FROM (SELECT name FROM pragma_table_info('snapshots') WHERE name='content_meta' UNION ALL SELECT name FROM pragma_table_info('factory_resources') WHERE name='content_meta')",
			);
			const migrated = Number(rows[0]?.migrated);
			if (migrated === 2) continue;
			if (migrated !== 0) throw new Error("Partial source content migration");
		}
		if (file === "0017_star_provenance.sql") {
			const rows = d1Raw(
				"SELECT COUNT(*) AS migrated FROM pragma_table_info('repo_stars') WHERE name IN ('starred','source','updated_at','reason')",
			);
			const migrated = Number(rows[0]?.migrated);
			if (migrated === 4) continue;
			if (migrated !== 0) throw new Error("Partial star provenance migration");
		}
		if (file === "0020_catalog_identity_safety.sql") {
			const rows = d1Raw(
				"SELECT 'name_current' AS name,CASE WHEN type='INTEGER' AND \"notnull\"=1 AND dflt_value='1' THEN 'valid' ELSE 'invalid' END AS sql FROM pragma_table_info('catalog_repositories') WHERE name='name_current' UNION ALL SELECT name,sql FROM sqlite_master WHERE name IN ('catalog_displaced_state','catalog_unconfirmed','catalog_current_name','catalog_unconfirmed_cursor')",
			);
			const objects = new Map(rows.map((row) => [String(row.name ?? ""), String(row.sql ?? "")]));
			if (
				objects.has("name_current") ||
				objects.has("catalog_displaced_state") ||
				objects.has("catalog_unconfirmed")
			) {
				const normalize = (sql: string) =>
					sql
						.replace(/IF NOT EXISTS/g, "")
						.replace(/\s+/g, "")
						.replace(/;$/, "");
				const definitions =
					readFileSync(join(migrations, file), "utf8").match(
						/CREATE (?:TABLE|UNIQUE INDEX|INDEX)[^;]+;/g,
					) ?? [];
				if (
					objects.get("name_current") !== "valid" ||
					definitions.length !== 4 ||
					!definitions.every((definition) => {
						const name = /IF NOT EXISTS (\w+)/.exec(definition)?.[1];
						return name && normalize(objects.get(name) ?? "") === normalize(definition);
					})
				)
					throw new Error("Partial catalog identity safety migration");
				continue;
			}
		}
		d1File(join(migrations, file));
	}
}
