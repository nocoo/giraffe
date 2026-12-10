import { agentStateSummary, type RepoAgentState } from "../../lib/repo-agent-state";
import type { RepoMeta } from "../../lib/repo-meta";
import { ApiError } from "../lib/error-ui";
import type { CandyTone } from "../lib/format";
import { isValidRepoPart } from "./repo-detail";
import { loadKind } from "./snapshot";

async function loadRepoResource<T extends { account_id: string }>(
	owner: string,
	name: string,
	suffix: string,
): Promise<T | { missing: true }> {
	if (!isValidRepoPart(owner) || !isValidRepoPart(name)) return { missing: true };
	try {
		return await loadKind<T>(`repos/${owner}/${name}/${suffix}`);
	} catch (error) {
		if (error instanceof ApiError && error.code === "not_found") return { missing: true };
		throw error;
	}
}

export const loadRepoAgentState = (owner: string, name: string) =>
	loadRepoResource<RepoAgentState>(owner, name, "agent-state");

export const loadRepoMeta = (owner: string, name: string) =>
	loadRepoResource<RepoMeta>(owner, name, "meta");

const CATEGORY_LABELS: Record<string, string> = {
	app: "应用",
	"docs-vault": "文档库",
	profile: "个人主页",
	repro: "问题复现",
	derivative: "衍生项目",
};

export const categoryLabel = (category: string | null | undefined): string =>
	(category && CATEGORY_LABELS[category]) || "未分类";

const STATUS_STYLES = {
	ok: { label: "正常", tone: "green" },
	attention: { label: "需关注", tone: "amber" },
	blocked: { label: "阻塞", tone: "rose" },
} satisfies Record<string, { label: string; tone: CandyTone }>;

export function agentStatePresentation(payload: Record<string, unknown> | null) {
	const summary = agentStateSummary(payload);
	const reviewed = payload?.last_reviewed_at;
	return {
		...summary,
		...(summary.status
			? STATUS_STYLES[summary.status]
			: { label: "未标记", tone: "gray" as CandyTone }),
		lastReviewedAt:
			typeof reviewed === "string" && Number.isFinite(Date.parse(reviewed)) ? reviewed : null,
	};
}
