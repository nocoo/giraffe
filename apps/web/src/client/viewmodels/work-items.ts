import type { SnapshotFreshness } from "../../lib/snapshot-freshness";
import { getRepositoryScope, scopedResource } from "./scope";
import { filterAndSort, loadKind } from "./snapshot";

export type WorkItemSort = "updated" | "repo";
export type IssueSort = WorkItemSort;
export type PullSort = WorkItemSort;

export type IssueRow = {
	name_with_owner: string;
	number: number;
	title: string;
	url: string;
	created_at: string;
	updated_at: string;
	author_login: string | null;
	labels: { name: string; color: string }[];
	comments_count: number;
};

export type IssuesSnapshot = {
	freshness?: SnapshotFreshness;
	account_id: string;
	fetched_at: string;
	truncated: boolean;
	issues: IssueRow[];
};

export type PullRow = {
	name_with_owner: string;
	number: number;
	title: string;
	url: string;
	created_at: string;
	updated_at: string;
	author_login: string | null;
	is_draft: boolean;
	review_decision: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null;
	additions: number;
	deletions: number;
	base_ref: string;
	head_ref: string;
};

export type PullsSnapshot = {
	freshness?: SnapshotFreshness;
	account_id: string;
	fetched_at: string;
	truncated: boolean;
	pull_requests: PullRow[];
};

function visibleWorkItems<
	T extends { name_with_owner: string; number: number; title: string; updated_at: string },
>(rows: T[], query: string, key: WorkItemSort): T[] {
	return filterAndSort(
		rows,
		query,
		(row) => `${row.name_with_owner} ${row.title}`,
		(a, b) =>
			key === "repo"
				? a.name_with_owner.localeCompare(b.name_with_owner) || a.number - b.number
				: b.updated_at.localeCompare(a.updated_at),
	);
}

export const visibleIssues = (issues: IssueRow[], query: string, key: IssueSort): IssueRow[] =>
	visibleWorkItems(issues, query, key);

export const visiblePulls = (rows: PullRow[], query: string, key: PullSort): PullRow[] =>
	visibleWorkItems(rows, query, key);

export const loadIssues = (
	scope = getRepositoryScope(),
): Promise<IssuesSnapshot | { missing: true }> =>
	loadKind<IssuesSnapshot>(scopedResource("issues", scope));

export const loadPulls = (
	scope = getRepositoryScope(),
): Promise<PullsSnapshot | { missing: true }> =>
	loadKind<PullsSnapshot>(scopedResource("prs", scope));
