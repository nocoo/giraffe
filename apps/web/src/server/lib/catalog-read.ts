import { z } from "zod";
import type { FactoryRepo } from "../../lib/factory-types";
import { storedContent, withContent } from "./content-version";
import type { Db } from "./db/d1";
import { ApiError } from "./errors";

const identities = new WeakMap<object, string>();

export function identifyCatalogRow<Row extends object>(
	row: Row,
	identity: string | undefined,
): Row {
	if (identity !== undefined) identities.set(row, identity);
	return row;
}

export function catalogRowIdentity(row: object): string | undefined {
	return identities.get(row);
}

export function catalogRowIdentityFromRecord(repo: Record<string, unknown>): string | undefined {
	return identities.get(repo) ?? (typeof repo.id === "string" ? repo.id : undefined);
}

export type CatalogRow = {
	repo_id: string;
	repo: string;
	fetched_at: string;
};

export function catalogFactoryRepo<Repo extends Pick<FactoryRepo, "id" | "name" | "observation">>(
	repo: Repo,
	rows: CatalogRow[],
): Repo | null {
	const current = rows.find((row) => row.repo_id === repo.id);
	if (!current) {
		const named = rows.find((row) => row.repo.toLowerCase() === repo.name.toLowerCase());
		return named?.repo_id ? null : repo;
	}
	if (current.repo === repo.name) return repo;
	return {
		...repo,
		name: current.repo,
		...(repo.observation
			? { observation: { ...repo.observation, repo: repo.observation.repo ?? repo.name } }
			: {}),
	};
}

export function catalogInclude(query: Record<string, string[]>) {
	for (const [key, values] of Object.entries(query))
		if (!["scope", "include"].includes(key) || values.length !== 1)
			throw new ApiError(400, "validation_failed", "Invalid repository filters");
	if (query.include && query.include[0] !== "removed")
		throw new ApiError(400, "validation_failed", "Invalid repository inclusion");
	return query.include?.[0] === "removed";
}

export function catalogView(
	snapshot: Record<string, unknown> | null,
	rows: CatalogRow[],
	_includeRemoved = false,
) {
	if (!snapshot || !Array.isArray(snapshot.repos)) return snapshot;
	const byName = new Map(rows.map((row) => [row.repo.toLowerCase(), row]));
	const current = snapshot.repos.map((value) => {
		if (!value || typeof value !== "object" || typeof value.name_with_owner !== "string")
			return value;
		const row = byName.get(value.name_with_owner.toLowerCase());
		return identifyCatalogRow(
			{
				...value,
				first_seen_at: value.first_seen_at ?? null,
				last_seen_at: row?.fetched_at ?? value.last_seen_at ?? null,
				removed_at: null,
				archived_changed_at: value.archived_changed_at ?? null,
			},
			row?.repo_id,
		);
	});
	return withContent({ ...snapshot, repos: current }, storedContent(snapshot));
}

export async function readCatalogChanges(
	_db: Db,
	_account: string,
	query: Record<string, string[]>,
): Promise<never> {
	if (Object.keys(query).some((key) => key !== "since") || query.since?.length !== 1)
		throw new ApiError(400, "validation_failed", "A single since timestamp is required");
	const parsed = z.string().datetime({ offset: true }).safeParse(query.since[0]);
	if (!parsed.success) throw new ApiError(400, "validation_failed", "Invalid catalog cursor");
	throw new ApiError(
		409,
		"catalog_unpublished",
		"Current refresh observations do not retain catalog change history",
	);
}
