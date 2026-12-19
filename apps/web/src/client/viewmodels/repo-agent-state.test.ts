import { afterEach, expect, it, vi } from "bun:test";
import {
	agentStatePresentation,
	categoryLabel,
	loadRepoAgentState,
	loadRepoMeta,
} from "./repo-agent-state";
import { setActiveAccountId } from "./session";

afterEach(() => {
	setActiveAccountId(null);
	vi.unstubAllGlobals();
});

it("reads repo agent-state and metadata through account-fenced routes", async () => {
	setActiveAccountId("a");
	const state = {
		account_id: "a",
		repo: "owner/app",
		repo_removed: false,
		revision: 2,
		payload: { summary: "Ready", status: "ok" },
		updated_at: "2026-10-22T00:00:00Z",
		updated_by: "agent",
	};
	const meta = { account_id: "a", created_at: "2026-01-01T00:00:00Z", category: "docs-vault" };
	const accounts = () =>
		Response.json({ accounts: [{ id: "a", login: "owner", is_active: true }] });
	const fetcher = vi.fn(async (input: RequestInfo | URL) => {
		const url = String(input);
		if (url === "/api/accounts") return accounts();
		return Response.json(url.endsWith("/meta") ? meta : state);
	});
	vi.stubGlobal("fetch", fetcher);
	expect(await loadRepoAgentState("owner", "app")).toEqual(state);
	expect(await loadRepoMeta("owner", "app")).toEqual(
		meta as Awaited<ReturnType<typeof loadRepoMeta>>,
	);
	expect(fetcher.mock.calls.map((c) => c[0])).toEqual([
		"/api/accounts",
		"/api/repos/owner/app/agent-state",
		"/api/accounts",
		"/api/repos/owner/app/meta",
	]);
	expect(await loadRepoAgentState("..", "app")).toEqual({ missing: true });
	expect(await loadRepoMeta("owner", "..")).toEqual({ missing: true });

	for (const [code, status] of [
		["not_found", 404],
		["db_error", 500],
	] as const) {
		vi.stubGlobal("fetch", async (input: RequestInfo | URL) =>
			String(input) === "/api/accounts"
				? accounts()
				: Response.json({ error: { code, message: "Unavailable" } }, { status }),
		);
		if (status === 404) {
			expect(await loadRepoAgentState("owner", "missing")).toEqual({ missing: true });
			expect(await loadRepoMeta("owner", "missing")).toEqual({ missing: true });
		} else {
			await expect(loadRepoAgentState("owner", "app")).rejects.toMatchObject({ status: 500 });
			await expect(loadRepoMeta("owner", "app")).rejects.toMatchObject({ status: 500 });
		}
	}
});

it("presents agent-state statuses and repository categories", () => {
	expect(
		agentStatePresentation({
			summary: "Review needed",
			status: "attention",
			last_reviewed_at: "2026-10-22T00:00:00Z",
		}),
	).toMatchObject({
		summary: "Review needed",
		status: "attention",
		label: "需关注",
		tone: "amber",
		lastReviewedAt: "2026-10-22T00:00:00Z",
	});
	expect(agentStatePresentation({ status: "ok" })).toMatchObject({ label: "正常", tone: "green" });
	expect(agentStatePresentation({ status: "blocked" })).toMatchObject({
		label: "阻塞",
		tone: "rose",
	});
	expect(
		agentStatePresentation({
			summary: "x".repeat(201),
			status: "unknown",
			last_reviewed_at: "not a date",
		}),
	).toMatchObject({ summary: null, status: null, lastReviewedAt: null });
	expect(agentStatePresentation(null)).toMatchObject({
		summary: null,
		status: null,
		lastReviewedAt: null,
	});
	expect(
		["app", "docs-vault", "profile", "repro", "derivative", null, "unknown"].map(categoryLabel),
	).toEqual(["应用", "文档库", "个人主页", "问题复现", "衍生项目", "未分类", "未分类"]);
});
