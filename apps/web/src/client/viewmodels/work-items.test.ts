import { afterEach, describe, expect, it, vi } from "bun:test";
import { setActiveAccountId } from "./session";
import {
	type IssueRow,
	loadIssues,
	loadPulls,
	type PullRow,
	visibleIssues,
	visiblePulls,
} from "./work-items";

const issues: IssueRow[] = [
	{
		name_with_owner: "octocat/hello-world",
		number: 2,
		title: "Second bug",
		url: "https://github.com/octocat/hello-world/issues/2",
		created_at: "2026-09-01T00:00:00.000Z",
		updated_at: "2026-09-01T00:00:00.000Z",
		author_login: "octocat",
		labels: [],
		comments_count: 1,
	},
	{
		name_with_owner: "octocat/alpha",
		number: 1,
		title: "First task",
		url: "https://github.com/octocat/alpha/issues/1",
		created_at: "2026-09-02T00:00:00.000Z",
		updated_at: "2026-09-02T00:00:00.000Z",
		author_login: null,
		labels: [],
		comments_count: 0,
	},
];

const pulls: PullRow[] = [
	{
		name_with_owner: "octocat/hello-world",
		number: 4,
		title: "Add feature",
		url: "https://github.com/octocat/hello-world/pull/4",
		created_at: "2026-09-01T00:00:00.000Z",
		updated_at: "2026-09-01T00:00:00.000Z",
		author_login: "octocat",
		is_draft: false,
		review_decision: "APPROVED",
		additions: 12,
		deletions: 3,
		base_ref: "main",
		head_ref: "feat",
	},
	{
		name_with_owner: "octocat/alpha",
		number: 2,
		title: "Fix typo",
		url: "https://github.com/octocat/alpha/pull/2",
		created_at: "2026-09-02T00:00:00.000Z",
		updated_at: "2026-09-02T00:00:00.000Z",
		author_login: "dev",
		is_draft: true,
		review_decision: null,
		additions: 1,
		deletions: 1,
		base_ref: "main",
		head_ref: "fix",
	},
];

describe("work-items viewmodel", () => {
	afterEach(() => {
		setActiveAccountId(null);
		vi.stubGlobal("fetch", () => {
			throw new Error("network denied in L1");
		});
	});

	it("filters and sorts issues and pull requests", () => {
		expect(visibleIssues(issues, "bug", "updated").map((r) => r.number)).toEqual([2]);
		expect(visibleIssues(issues, "", "updated").map((r) => r.number)).toEqual([1, 2]);
		expect(visibleIssues(issues, "", "repo").map((r) => r.name_with_owner)).toEqual([
			"octocat/alpha",
			"octocat/hello-world",
		]);
		expect(visiblePulls(pulls, "typo", "updated").map((r) => r.number)).toEqual([2]);
		expect(visiblePulls(pulls, "", "updated").map((r) => r.number)).toEqual([2, 4]);
		expect(visiblePulls(pulls, "", "repo").map((r) => r.name_with_owner)).toEqual([
			"octocat/alpha",
			"octocat/hello-world",
		]);
	});

	it("loads issues and pull requests, maps snapshot_missing, and rethrows errors", async () => {
		const accounts = () =>
			Response.json({ accounts: [{ id: "acc1", login: "o", is_active: true }] });
		vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url === "/api/accounts") return accounts();
			if (url === "/api/issues?scope=starred") {
				return Response.json({ account_id: "acc1", fetched_at: "t", truncated: false, issues });
			}
			if (url === "/api/prs?scope=starred") {
				return Response.json({
					account_id: "acc1",
					fetched_at: "t",
					truncated: false,
					pull_requests: pulls,
				});
			}
			throw new Error(url);
		});
		expect("missing" in (await loadIssues())).toBe(false);
		expect("missing" in (await loadPulls())).toBe(false);

		vi.stubGlobal("fetch", async (input: RequestInfo | URL) =>
			String(input) === "/api/accounts"
				? accounts()
				: Response.json({ error: { code: "snapshot_missing", message: "n" } }, { status: 409 }),
		);
		expect(await loadIssues()).toEqual({ missing: true });
		expect(await loadPulls()).toEqual({ missing: true });

		vi.stubGlobal("fetch", async (input: RequestInfo | URL) =>
			String(input) === "/api/accounts"
				? accounts()
				: Response.json({ error: { code: "github_error", message: "x" } }, { status: 502 }),
		);
		await expect(loadIssues()).rejects.toMatchObject({ code: "github_error" });
		await expect(loadPulls()).rejects.toMatchObject({ code: "github_error" });
	});
});
