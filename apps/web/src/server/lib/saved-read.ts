import { normalizeRepoDependencies } from "../../lib/factory-dependencies";
import {
	FACTORY_STREAMS,
	type FactoryRepo,
	type FactorySnapshot,
	type FactoryStreamData,
	type FactoryStreamName,
} from "../../lib/factory-types";
import { type CatalogRow, catalogView } from "./catalog-read";
import { decodeContent, storedContent, withContent } from "./content-version";
import type { Db } from "./db/d1";
import { readSnapshot, snapshotFromRows } from "./db/snapshots";
import { ApiError } from "./errors";
import type { StarRow } from "./repo-stars";
import type { SnapshotPage } from "./snapshot-pages";
import { policyFromSaved } from "./snapshot-projection";
import { type SnapshotScope, selectionFromStars } from "./snapshot-scope";

export type SavedAccount = string | null;
export type AccountObservationResource = "repos" | "issues" | "prs" | "ci" | "factory";
export type PublicationPage = SnapshotPage & { logical: string };
export type FactoryResourceRow = SnapshotPage & { source: "run" };

export type SavedAccountRead = {
	account: { id: string; login: string } | null;
	catalogPages: SnapshotPage[];
	sourcePages: SnapshotPage[];
	repositoryPages: SnapshotPage[];
	ciPages: SnapshotPage[];
	stars: StarRow[];
	catalogHistory: CatalogRow[];
};

export type SavedFactoryStream = {
	account: { id: string; login: string } | null;
	stars: StarRow[];
	catalogPages: SnapshotPage[];
	publicationPages: PublicationPage[];
	resourcePages: FactoryResourceRow[];
	catalogHistory: CatalogRow[];
};

const accountIdSql = (account: SavedAccount) =>
	account === null ? "(SELECT id FROM accounts WHERE is_active=1)" : "?";
const accountBindings = (account: SavedAccount): string[] => (account === null ? [] : [account]);

export function observationAccountStatement(db: Db, account: SavedAccount) {
	return db
		.prepare(`SELECT id,login FROM accounts WHERE id=${accountIdSql(account)}`)
		.bind(...accountBindings(account));
}

export function observationStarsStatement(db: Db, account: SavedAccount) {
	return db
		.prepare(
			`SELECT repo,starred,source,updated_at,reason FROM repo_stars WHERE account_id=${accountIdSql(account)} ORDER BY repo`,
		)
		.bind(...accountBindings(account));
}

export function activeCatalogStatement(db: Db, account: SavedAccount, name?: string) {
	if (name !== undefined) {
		return db
			.prepare(
				`SELECT repo_id,repo,fetched_at FROM refresh_catalog WHERE account_id=${accountIdSql(account)} AND repo=? COLLATE NOCASE AND active=1`,
			)
			.bind(...accountBindings(account), name);
	}
	return db
		.prepare(
			`SELECT repo_id,repo,fetched_at FROM refresh_catalog WHERE account_id=${accountIdSql(account)} AND active=1 ORDER BY repo,repo_id`,
		)
		.bind(...accountBindings(account));
}

export function logicalSnapshotStatement(db: Db, account: SavedAccount, logical: string) {
	return db
		.prepare(
			`SELECT kind, payload, content_meta FROM refresh_snapshots WHERE account_id = ${accountIdSql(account)} AND kind IN (?, ?)`,
		)
		.bind(...accountBindings(account), logical, `${logical}#2`);
}

export function repositoryPagesStatement(db: Db, account: SavedAccount, suffix: string) {
	return db
		.prepare(
			`SELECT kind, payload, content_meta FROM refresh_snapshots WHERE account_id=${accountIdSql(account)} AND (kind LIKE ? OR kind LIKE ?)`,
		)
		.bind(...accountBindings(account), `repo:%:${suffix}`, `repo:%:${suffix}#2`);
}

export function ciPagesStatement(db: Db, account: SavedAccount) {
	return db
		.prepare(
			`SELECT kind, payload, fetched_at, content_meta FROM refresh_snapshots WHERE account_id=${accountIdSql(account)} AND kind LIKE 'repo:%' AND (kind LIKE '%:actions' OR kind LIKE '%:actions#2' OR kind LIKE '%:releases' OR kind LIKE '%:releases#2' OR kind LIKE '%:details' OR kind LIKE '%:details#2')`,
		)
		.bind(...accountBindings(account));
}

export function publicationSnapshotStatement(db: Db, account: SavedAccount) {
	return db
		.prepare(
			`SELECT kind,payload,content_meta,'factory' AS logical FROM refresh_snapshots WHERE account_id=${accountIdSql(account)} AND kind IN ('factory','factory#2')`,
		)
		.bind(...accountBindings(account));
}

export function publicationRetentionStatement(
	db: Db,
	account: string,
	names: string[],
	identities: string[],
) {
	return db
		.prepare(
			`WITH publication AS (
 SELECT kind, payload FROM refresh_snapshots
 WHERE account_id=? AND kind IN ('factory','factory#2') AND json_valid(payload,2) AND json_type(payload,'$.repos')='array'
  AND EXISTS (SELECT 1 FROM refresh_snapshots h WHERE h.account_id=? AND h.kind='factory')
)
SELECT json_object('id',json_extract(repository.value,'$.id'),'name',json_extract(repository.value,'$.name'),
 'coverage',json((SELECT json_group_object(stream.value,json_object('retained',json(CASE
  WHEN json_type(repository.value,'$.coverage.' || stream.value || '.retained')='true' THEN 'true' ELSE 'false' END)))
  FROM json_each(?) stream))) AS payload
FROM publication,json_each(publication.payload,'$.repos') repository
WHERE lower(json_extract(repository.value,'$.name')) IN (SELECT value FROM json_each(?))
 OR json_extract(repository.value,'$.id') IN (SELECT value FROM json_each(?))
ORDER BY publication.kind, CAST(repository.key AS INTEGER)`,
		)
		.bind(
			account,
			account,
			JSON.stringify(FACTORY_STREAMS),
			JSON.stringify(names),
			JSON.stringify(identities),
		);
}

export function normalizePublication(snapshot: FactorySnapshot): FactorySnapshot {
	return withContent(
		{ ...snapshot, repos: snapshot.repos.map(normalizeRepoDependencies) },
		storedContent(snapshot),
	) as FactorySnapshot;
}

export async function publishedFactory(db: Db, account: string): Promise<FactorySnapshot | null> {
	const snapshot = await readSnapshot(db, account, "factory");
	return snapshot ? normalizePublication(snapshot as FactorySnapshot) : null;
}

export function decodePublication(rows: PublicationPage[]): FactorySnapshot | null {
	const snapshot = snapshotFromRows(rows[0]?.logical ?? "factory", rows) as FactorySnapshot | null;
	return snapshot ? normalizePublication(snapshot) : null;
}

export function savedAccountPolicy(
	saved: SavedAccountRead,
	scope: SnapshotScope,
	catalog = snapshotFromRows("repos", saved.catalogPages),
	includeRemoved = false,
) {
	return policyFromSaved(
		catalogView(catalog, saved.catalogHistory, includeRemoved),
		selectionFromStars(saved.stars, scope),
		saved.account?.login ?? "",
		saved.catalogHistory,
	);
}

export function accountReadPlan(
	db: Db,
	account: SavedAccount,
	resource: AccountObservationResource,
	_scope: SnapshotScope,
) {
	const statements = [
		observationAccountStatement(db, account),
		observationStarsStatement(db, account),
		logicalSnapshotStatement(db, account, "repos"),
	];
	const sourceIndex = resource === "repos" ? 2 : statements.length;
	if (resource === "factory") statements.push(publicationSnapshotStatement(db, account));
	else if (resource !== "repos" && resource !== "ci")
		statements.push(logicalSnapshotStatement(db, account, resource));
	const repositoryIndex = statements.length;
	if (resource === "issues" || resource === "prs")
		statements.push(repositoryPagesStatement(db, account, resource));
	const ciIndex = statements.length;
	if (resource === "ci") statements.push(ciPagesStatement(db, account));
	const historyIndex = statements.length;
	statements.push(activeCatalogStatement(db, account));
	return {
		statements,
		decode(results: D1Result<unknown>[]): SavedAccountRead {
			if (results.length < statements.length || statements.some((_, index) => !results[index]))
				throw new ApiError(500, "db_error", "incomplete observation batch");
			const rows = <T>(index: number) => results[index]?.results as T[];
			return {
				account: rows<SavedAccountRead["account"]>(0)[0] ?? null,
				stars: rows<StarRow>(1),
				catalogPages: rows<SnapshotPage>(2),
				sourcePages: resource === "ci" ? [] : rows<SnapshotPage>(sourceIndex),
				repositoryPages:
					resource === "issues" || resource === "prs" ? rows<SnapshotPage>(repositoryIndex) : [],
				ciPages: resource === "ci" ? rows<SnapshotPage>(ciIndex) : [],
				catalogHistory: rows<CatalogRow>(historyIndex),
			};
		},
	};
}

export function repositoryReadPlan(db: Db, account: string, name: string, tab: string) {
	const logical = `repo:${name}:${tab}`;
	const statements = [
		logicalSnapshotStatement(db, account, "repos"),
		db
			.prepare(
				"SELECT kind,payload,content_meta FROM refresh_snapshots WHERE account_id=? AND kind COLLATE NOCASE IN (?,?)",
			)
			.bind(account, logical, `${logical}#2`),
	];
	return {
		statements,
		decode(results: D1Result<SnapshotPage>[]) {
			if (!results[0] || !results[1])
				throw new ApiError(500, "db_error", "incomplete repository batch");
			return { catalogPages: results[0].results, pages: results[1].results };
		},
	};
}

export function factoryStreamReadPlan(
	db: Db,
	account: SavedAccount,
	name: string,
	stream: string,
	options: { catalog?: boolean; policy?: boolean } = {},
) {
	const statements: D1PreparedStatement[] = [];
	if (options.policy)
		statements.push(
			observationAccountStatement(db, account),
			observationStarsStatement(db, account),
		);
	const catalogIndex = statements.length;
	if (options.catalog || options.policy)
		statements.push(logicalSnapshotStatement(db, account, "repos"));
	const publicationIndex = statements.length;
	statements.push(publicationSnapshotStatement(db, account));
	const resourceIndex = statements.length;
	statements.push(
		db
			.prepare(
				`SELECT 'run' AS source,'' AS kind,r.payload,r.content_meta FROM refresh_resources r JOIN refresh_catalog c ON c.account_id=r.account_id AND c.repo_id=r.repo_id WHERE c.account_id=${accountIdSql(account)} AND c.repo=? COLLATE NOCASE AND c.active=1 AND r.stream=?`,
			)
			.bind(...accountBindings(account), name, stream),
	);
	const historyIndex = statements.length;
	statements.push(activeCatalogStatement(db, account, name));
	return {
		statements,
		decode(results: D1Result<unknown>[]): SavedFactoryStream {
			if (results.length < statements.length || statements.some((_, i) => !results[i]))
				throw new ApiError(500, "db_error", "incomplete stream batch");
			const rows = <T>(index: number) => results[index]?.results as T[];
			return {
				account: options.policy ? (rows<SavedFactoryStream["account"]>(0)[0] ?? null) : null,
				stars: options.policy ? rows<StarRow>(1) : [],
				catalogPages: options.catalog || options.policy ? rows<SnapshotPage>(catalogIndex) : [],
				publicationPages: rows<PublicationPage>(publicationIndex),
				resourcePages: rows<FactoryResourceRow>(resourceIndex),
				catalogHistory: rows<CatalogRow>(historyIndex),
			};
		},
	};
}

export function factoryStreamPolicy(saved: SavedFactoryStream, scope: SnapshotScope) {
	return policyFromSaved(
		snapshotFromRows("repos", saved.catalogPages),
		selectionFromStars(saved.stars, scope),
		saved.account?.login ?? "",
		saved.catalogHistory,
	);
}

export function decodeFactoryResource(
	saved: SavedFactoryStream,
	snap: FactorySnapshot,
	repo: FactoryRepo,
	stream: string,
	withContentMeta = false,
) {
	const coverage = repo.coverage[stream as FactoryStreamName];
	const version = coverage.observation?.version ?? repo.observation?.version ?? snap.runId;
	if (
		stream === "dependencies" &&
		coverage.status === "unavailable" &&
		coverage.reason === "dependency_analysis_unavailable"
	) {
		const data: FactoryStreamData = {
			runId: version,
			items: [],
			next: null,
			ranges: [snap.window],
			coverage,
		};
		return { data, content: null };
	}
	const row = saved.resourcePages[0];
	const data = row ? (JSON.parse(row.payload) as FactoryStreamData) : null;
	const meta = withContentMeta ? decodeContent(row?.content_meta) : null;
	const content = meta?.version === version ? meta.hash : null;
	return { data, content };
}
