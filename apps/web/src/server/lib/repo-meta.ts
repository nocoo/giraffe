import { agentStateSummary, type RepoAgentStateSummary } from "../../lib/repo-agent-state";
import {
	type RepoCategory,
	type RepoMeta,
	type RepoMetaFields,
	repoMetaWriteSchema,
} from "../../lib/repo-meta";
import { catalogRowIdentityFromRecord, identifyCatalogRow } from "./catalog-read";
import type { Db } from "./db/d1";
import { ApiError } from "./errors";

type Source = "agent" | "catalog" | null;
type MetaRow = {
	identity_key: string;
	repo: string;
	first_seen_at: string | null;
	removed_at: string | null;
	created_at: string | null;
	archived_at: string | null;
	category: RepoCategory | null;
	exclusion_reason: string | null;
	updated_at: string | null;
	created_at_source: Source;
	archived_at_source: Source;
	category_source: Source;
	exclusion_reason_source: Source;
};
type EnrichRow = MetaRow & {
	state_revision: number | null;
	state_updated_at: string | null;
	state_summary: unknown;
	state_status: unknown;
};
const TARGET =
	"SELECT repo_id FROM refresh_catalog WHERE account_id=? AND repo=? COLLATE NOCASE AND active=1";
const COLUMNS =
	"c.repo_id AS identity_key,c.repo,NULL AS first_seen_at,NULL AS removed_at,m.created_at,m.archived_at,m.category,m.exclusion_reason,m.updated_at,m.created_at_source,m.archived_at_source,m.category_source,m.exclusion_reason_source";
const FIELDS = ["created_at", "archived_at", "category", "exclusion_reason"] as const;

function fields(row: MetaRow): RepoMetaFields {
	const field_sources: RepoMetaFields["field_sources"] = {};
	for (const field of FIELDS) {
		const source = row[`${field}_source`];
		if (source !== null) field_sources[field] = source;
	}
	return {
		created_at: row.created_at,
		first_seen_at: row.first_seen_at,
		archived_at: row.archived_at,
		deleted_at: row.removed_at,
		category: row.category,
		exclusion_reason: row.exclusion_reason,
		updated_at: row.updated_at,
		field_sources,
	};
}

function wire(account: string, row: MetaRow): RepoMeta {
	return {
		account_id: account,
		repo: row.repo,
		repo_removed: row.removed_at !== null,
		...fields(row),
	};
}

export async function readRepoMeta(db: Db, account: string, name: string): Promise<RepoMeta> {
	const row = await db
		.prepare(
			`SELECT ${COLUMNS} FROM refresh_catalog c LEFT JOIN repo_meta m ON m.account_id=c.account_id AND m.identity_key=c.repo_id WHERE c.account_id=? AND c.repo=? COLLATE NOCASE AND c.active=1`,
		)
		.bind(account, name)
		.first<MetaRow>();
	if (!row) throw new ApiError(404, "not_found", "Repository not found");
	return wire(account, row);
}

export async function writeRepoMeta(
	db: Db,
	account: string,
	name: string,
	input: unknown,
): Promise<RepoMeta> {
	const parsed = repoMetaWriteSchema.safeParse(input);
	if (!parsed.success) throw new ApiError(400, "invalid_payload", "Invalid repository metadata");
	const patch = parsed.data;
	const columns = FIELDS.flatMap((field) => [field, `${field}_source`]);
	const updates = columns
		.map((column) => `${column}=COALESCE(excluded.${column},repo_meta.${column})`)
		.join(",");
	const values = FIELDS.flatMap((field) => [
		patch[field] ?? null,
		patch[field] === undefined ? null : "agent",
	]);
	const row = await db
		.prepare(
			`INSERT INTO repo_meta(account_id,identity_key,${columns.join(",")},updated_at) SELECT ?,repo_id,${columns.map(() => "?").join(",")},? FROM refresh_catalog WHERE account_id=? AND active=1 AND repo_id=(${TARGET}) ON CONFLICT(account_id,identity_key) DO UPDATE SET ${updates},updated_at=excluded.updated_at RETURNING *,(SELECT repo FROM refresh_catalog c WHERE c.account_id=repo_meta.account_id AND c.repo_id=repo_meta.identity_key AND c.active=1) AS repo,NULL AS first_seen_at,NULL AS removed_at`,
		)
		.bind(account, ...values, new Date().toISOString(), account, account, name)
		.first<MetaRow>();
	if (!row) throw new ApiError(404, "not_found", "Repository not found");
	return wire(account, row);
}

export async function enrichRepos(db: Db, account: string, data: Record<string, unknown>) {
	const repos = (Array.isArray(data.repos) ? data.repos : []) as Record<string, unknown>[];
	if (!repos.length) return { ...data, repos: [] as Record<string, unknown>[] };
	const result = await db
		.prepare(
			`SELECT ${COLUMNS},s.revision AS state_revision,s.updated_at AS state_updated_at,CASE WHEN json_type(s.payload,'$.summary')='text' THEN json_extract(s.payload,'$.summary') END AS state_summary,CASE WHEN json_type(s.payload,'$.status')='text' THEN json_extract(s.payload,'$.status') END AS state_status FROM refresh_catalog c LEFT JOIN repo_meta m ON m.account_id=c.account_id AND m.identity_key=c.repo_id LEFT JOIN repo_agent_state s ON s.account_id=c.account_id AND s.identity_key=c.repo_id WHERE c.account_id=? AND c.active=1`,
		)
		.bind(account)
		.all<EnrichRow>();
	const rows = new Map(result.results.map((row) => [row.identity_key, row]));
	const identityByName = new Map(
		result.results.map((row) => [row.repo.toLowerCase(), row.identity_key]),
	);
	return {
		...data,
		repos: repos.map((repo) => {
			const identity =
				catalogRowIdentityFromRecord(repo) ??
				(typeof repo.name_with_owner === "string"
					? identityByName.get(repo.name_with_owner.toLowerCase())
					: undefined);
			const row = identity === undefined ? undefined : rows.get(identity);
			const agent_state: RepoAgentStateSummary | null =
				row && row.state_revision !== null && row.state_updated_at !== null
					? {
							revision: row.state_revision,
							updated_at: row.state_updated_at,
							...agentStateSummary({ summary: row.state_summary, status: row.state_status }),
						}
					: null;
			return identifyCatalogRow({ ...repo, agent_state, meta: row ? fields(row) : null }, identity);
		}),
	};
}
