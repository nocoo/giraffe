import type { FactorySnapshot } from "../../lib/factory-types";
import { APP_VERSION } from "../../lib/version";
import type { Db } from "./db/d1";
import {
	type AccountObservationResource,
	observationStarsStatement,
	type SavedAccount,
} from "./saved-observation-statements";
import { validFactoryRate } from "./snapshot-projection";
import type { SnapshotScope } from "./snapshot-scope";

type MetaRow = {
	kind: string;
	content_meta: string;
	fetched_at: string;
	bytes: number;
};

type FactoryMetaRow = MetaRow & {
	valid: number;
	rate: string | null;
	run_id?: string;
	published_at?: string;
};

function accountId(account: SavedAccount): string {
	if (account !== null) return account;
	throw new Error("dashboard version requires a concrete account id");
}

function starsRevision(rows: { repo: string; starred: number; updated_at: string }[]): string {
	return rows.map((star) => `${star.repo}:${star.starred}:${star.updated_at}`).join("|");
}

function snapshotMetaSignature(rows: MetaRow[]): string {
	return rows
		.map((row) => `${row.kind}:${row.content_meta}:${row.fetched_at}:${row.bytes}`)
		.sort()
		.join("|");
}

function parseRate(row: FactoryMetaRow | undefined): string {
	if (!row) return "";
	if (!row.valid) return "malformed";
	if (!row.rate) return "";
	try {
		const valid = validFactoryRate(JSON.parse(row.rate) as FactorySnapshot["rate"]);
		return valid ? JSON.stringify(valid) : "";
	} catch {
		return "malformed";
	}
}

export async function accountObservationDataVersion(
	db: Db,
	account: SavedAccount,
	resource: AccountObservationResource,
	scope: SnapshotScope,
	includeRemoved = false,
): Promise<string> {
	const id = accountId(account);
	const kinds =
		resource === "issues" || resource === "prs"
			? [resource, `${resource}#2`, "repos", "repos#2"]
			: ["repos", "repos#2"];
	const placeholders = kinds.map(() => "?").join(",");
	const statements: D1PreparedStatement[] = [
		observationStarsStatement(db, id),
		db
			.prepare(
				"SELECT COUNT(*) AS count, IFNULL(MAX(fetched_at),'') AS fetched, IFNULL(GROUP_CONCAT(repo_id || ':' || repo, '|'), '') AS members FROM (SELECT repo_id, repo, fetched_at FROM refresh_catalog WHERE account_id=? AND active=1 ORDER BY repo_id)",
			)
			.bind(id),
		db
			.prepare(
				`SELECT kind, IFNULL(content_meta,'') AS content_meta, fetched_at, length(payload) AS bytes FROM refresh_snapshots WHERE account_id=? AND kind IN (${placeholders}) ORDER BY kind`,
			)
			.bind(id, ...kinds),
	];
	let factoryIndex = -1;
	if (resource === "factory" || resource === "repos") {
		factoryIndex = statements.length;
		statements.push(
			db
				.prepare(
					"SELECT kind, IFNULL(content_meta,'') AS content_meta, fetched_at, length(payload) AS bytes, json_valid(payload,2) AS valid, CASE WHEN json_valid(payload,2) AND json_type(payload,'$.rate')='object' THEN json_extract(payload,'$.rate') END AS rate FROM refresh_snapshots WHERE account_id=? AND kind IN ('factory','factory#2') ORDER BY kind",
				)
				.bind(id),
		);
	}
	let agentIndex = -1;
	let metaIndex = -1;
	if (resource === "repos") {
		agentIndex = statements.length;
		statements.push(
			db
				.prepare(
					"SELECT COUNT(*) AS count, IFNULL(MAX(revision),0) AS revision, IFNULL(MAX(updated_at),'') AS updated FROM repo_agent_state WHERE account_id=?",
				)
				.bind(id),
		);
		metaIndex = statements.length;
		statements.push(
			db
				.prepare(
					"SELECT COUNT(*) AS count, IFNULL(MAX(updated_at),'') AS updated, IFNULL(GROUP_CONCAT(identity_key || ':' || IFNULL(category,'') || ':' || IFNULL(exclusion_reason,''), '|'), '') AS summary FROM (SELECT identity_key, category, exclusion_reason, updated_at FROM repo_meta WHERE account_id=? ORDER BY identity_key)",
				)
				.bind(id),
		);
	}
	let pagesIndex = -1;
	if (resource === "issues" || resource === "prs") {
		pagesIndex = statements.length;
		statements.push(
			db
				.prepare(
					"SELECT kind, IFNULL(content_meta,'') AS content_meta, fetched_at, length(payload) AS bytes FROM refresh_snapshots WHERE account_id=? AND (kind LIKE ? OR kind LIKE ?) ORDER BY kind",
				)
				.bind(id, `repo:%:${resource}`, `repo:%:${resource}#2`),
		);
	} else if (resource === "ci") {
		pagesIndex = statements.length;
		statements.push(
			db
				.prepare(
					"SELECT kind, IFNULL(content_meta,'') AS content_meta, fetched_at, length(payload) AS bytes FROM refresh_snapshots WHERE account_id=? AND kind LIKE 'repo:%' AND (kind LIKE '%:actions' OR kind LIKE '%:actions#2' OR kind LIKE '%:releases' OR kind LIKE '%:releases#2' OR kind LIKE '%:details' OR kind LIKE '%:details#2') ORDER BY kind",
				)
				.bind(id),
		);
	}
	const results = await db.batch(statements);
	const rows = <T>(index: number) => (results[index]?.results ?? []) as T[];
	const catalog = rows<{ count: number; fetched: string; members: string }>(1)[0];
	const factoryRows = factoryIndex >= 0 ? rows<FactoryMetaRow>(factoryIndex) : [];
	const headFactory = factoryRows.find((row) => row.kind === "factory");
	const agent =
		agentIndex >= 0
			? rows<{ count: number; revision: number; updated: string }>(agentIndex)[0]
			: null;
	const meta =
		metaIndex >= 0 ? rows<{ count: number; updated: string; summary: string }>(metaIndex)[0] : null;
	return JSON.stringify({
		app: APP_VERSION,
		resource,
		scope,
		includeRemoved,
		account: id,
		stars: starsRevision(rows(0)),
		catalog: `${catalog?.count ?? 0}:${catalog?.fetched ?? ""}:${catalog?.members ?? ""}`,
		snapshots: snapshotMetaSignature(rows<MetaRow>(2)),
		...(factoryIndex >= 0 ? { factory: snapshotMetaSignature(factoryRows) } : {}),
		...(resource === "factory" ? { rate: parseRate(headFactory) } : {}),
		...(agent ? { agent: `${agent.count}:${agent.revision}:${agent.updated}` } : {}),
		...(meta ? { meta: `${meta.count}:${meta.updated}:${meta.summary}` } : {}),
		...(pagesIndex >= 0 ? { pages: snapshotMetaSignature(rows<MetaRow>(pagesIndex)) } : {}),
	});
}

export async function activityDataVersion(
	db: Db,
	account: string,
	queryKey: string,
): Promise<string> {
	const results = await db.batch([
		db
			.prepare(
				"SELECT kind, IFNULL(content_meta,'') AS content_meta, fetched_at, length(payload) AS bytes, json_valid(payload,2) AS valid, CASE WHEN json_valid(payload,2) THEN IFNULL(json_extract(payload,'$.publication.runId'), IFNULL(json_extract(payload,'$.runId'), '')) ELSE 'malformed' END AS run_id, CASE WHEN json_valid(payload,2) THEN IFNULL(json_extract(payload,'$.publication.publishedAt'), '') ELSE '' END AS published_at FROM refresh_snapshots WHERE account_id=? AND kind IN ('factory','factory#2') ORDER BY kind",
			)
			.bind(account),
		db
			.prepare(
				"SELECT COUNT(*) AS count, IFNULL(MAX(fetched_at),'') AS fetched FROM refresh_catalog WHERE account_id=? AND active=1",
			)
			.bind(account),
		db
			.prepare(
				"SELECT COUNT(*) AS count, IFNULL(MAX(fetched_at),'') AS fetched FROM refresh_repository_publications WHERE account_id=?",
			)
			.bind(account),
		db
			.prepare(
				"SELECT kind, IFNULL(content_meta,'') AS content_meta, fetched_at, length(payload) AS bytes FROM refresh_snapshots WHERE account_id=? AND (kind LIKE '%:actions' OR kind LIKE '%:actions#2') ORDER BY kind",
			)
			.bind(account),
		observationStarsStatement(db, account),
	]);
	const pubRows = (results[0]?.results ?? []) as FactoryMetaRow[];
	const head = pubRows.find((row) => row.kind === "factory");
	const catalog = results[1]?.results[0] as { count: number; fetched: string } | undefined;
	const repoPubs = results[2]?.results[0] as { count: number; fetched: string } | undefined;
	return JSON.stringify({
		app: APP_VERSION,
		kind: "activity",
		account,
		query: queryKey,
		publication: head
			? `${head.run_id ?? ""}:${head.published_at ?? ""}:${snapshotMetaSignature(pubRows)}`
			: "missing",
		catalog: `${catalog?.count ?? 0}:${catalog?.fetched ?? ""}`,
		repos: `${repoPubs?.count ?? 0}:${repoPubs?.fetched ?? ""}`,
		pages: snapshotMetaSignature((results[3]?.results ?? []) as MetaRow[]),
		stars: starsRevision(
			(results[4]?.results ?? []) as { repo: string; starred: number; updated_at: string }[],
		),
	});
}
