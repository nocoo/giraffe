import { describe, expect, it } from "bun:test";
import {
	mapActionRuns,
	mapIssues,
	mapPullRequests,
	mapReleases,
	mapRepoDetails,
	mapRepos,
	mapUser,
	parseScopes,
	scopesMissingMessage,
} from "./github-map";

describe("github-map", () => {
	it("detects missing required scopes", () => {
		expect(parseScopes("repo, read:org").missing).toEqual(["read:user", "notifications"]);
		expect(parseScopes("repo, read:org, read:user, notifications").missing).toEqual([]);
		expect(scopesMissingMessage(["read:user", "notifications"])).toBe(
			"缺少权限：read:user、notifications",
		);
		expect(mapUser({ login: "octocat" }).avatar_url).toBe("");
		expect(
			mapRepos([{ nameWithOwner: "o/n", stargazerCount: 1, owner: { login: "o" }, name: "n" }])[0],
		).toMatchObject({
			name_with_owner: "o/n",
			stargazer_count: 1,
		});
		expect(mapRepos([{ nameWithOwner: "o/n", issues: { totalCount: 4 } }])[0]).toMatchObject({
			open_issue_count: 4,
		});
	});

	it("maps remaining github payloads", () => {
		expect(
			mapIssues([
				null,
				{ __typename: "PullRequest" },
				{ number: 1, repository: { nameWithOwner: "o/n" }, author: "x" },
			]),
		).toEqual([expect.objectContaining({ number: 1, name_with_owner: "o/n", author_login: null })]);
		expect(mapPullRequests([null, { __typename: "Issue" }, { number: 2, additions: 3 }])).toEqual([
			expect.objectContaining({ number: 2, additions: 3 }),
		]);
		expect(
			mapRepoDetails({ description: "d", license: { spdx_id: "MIT" }, archived: true }),
		).toMatchObject({
			description: "d",
			license: "MIT",
			is_archived: true,
		});
		expect(mapRepoDetails({ license: "MIT" }).license).toBe("MIT");
		expect(mapActionRuns({ workflow_runs: [{ id: 1, name: "ci" }] })).toEqual([
			expect.objectContaining({ id: 1, name: "ci" }),
		]);
		expect(mapActionRuns({})).toEqual([]);
		expect(mapReleases([{ id: 1, tag_name: "v1" }])).toEqual([
			expect.objectContaining({ tag_name: "v1" }),
		]);
		expect(mapReleases(null as unknown as unknown[])).toEqual([]);
		expect(parseScopes(null).scopes).toBe("");
		expect(mapUser({}).login).toBe("");
		expect(
			mapIssues([{ labels: {}, created_at: "c", updated_at: "u", comments_count: 4 }])[0],
		).toMatchObject({
			created_at: "c",
			comments_count: 4,
			labels: [],
		});
		expect(
			mapPullRequests([
				{
					created_at: "c",
					updated_at: "u",
					draft: true,
					review_decision: "APPROVED",
					base_ref: "m",
					head_ref: "f",
				},
			])[0],
		).toMatchObject({ is_draft: true, review_decision: "APPROVED", base_ref: "m" });
		expect(
			mapRepoDetails({
				url: "u",
				fork_count: 2,
				open_issue_count: 3,
				stargazer_count: 4,
				is_archived: true,
			}),
		).toMatchObject({
			url: "u",
			fork_count: 2,
			is_archived: true,
		});
		expect(mapActionRuns({ workflow_runs: [null, {}] })).toEqual([
			expect.objectContaining({ id: 0, name: "" }),
		]);
		expect(mapReleases([null, {}])[0]).toMatchObject({ id: 0, tag_name: "" });
	});
});
