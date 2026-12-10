import type { SnapshotFreshness } from "./snapshot-freshness";

export type CiRun = {
	id: number;
	name: string;
	html_url: string;
	status: string;
	conclusion: string | null;
	event: string;
	head_branch: string | null;
	created_at: string;
	updated_at: string;
};
export type CiRelease = {
	id: number;
	tag_name: string;
	name: string | null;
	html_url: string;
	draft: boolean;
	prerelease: boolean;
	published_at: string | null;
};
export type Outcome = "success" | "failure" | "other" | "pending";
export type Verdict = "broken" | "flaky" | "healthy" | "idle";

const DAY = 86_400_000;
const CI_WINDOW_DAYS = 30;
export const CI_IDLE_DAYS = 14;
export const CI_RECENT = 10;
const CI_BROKEN_STREAK = 2;
const CI_CHRONIC_RATE = 0.5;
const CI_CHRONIC_MIN = 4;
export const CI_FAILED_CONCLUSIONS = new Set([
	"failure",
	"timed_out",
	"action_required",
	"startup_failure",
]);

function outcomeOf(run: Pick<CiRun, "status" | "conclusion">): Outcome {
	if (run.status !== "completed" || run.conclusion === null) return "pending";
	if (run.conclusion === "success") return "success";
	return CI_FAILED_CONCLUSIONS.has(run.conclusion) ? "failure" : "other";
}

const byNewest = (a: CiRun, b: CiRun) => b.created_at.localeCompare(a.created_at) || b.id - a.id;

export function classifyStream(runs: CiRun[], now: string) {
	const since = Date.parse(now) - CI_WINDOW_DAYS * DAY;
	const sorted = [...runs].sort(byNewest);
	const lastRun = sorted[0]?.created_at ?? null;
	const inactive = lastRun !== null && Date.parse(now) - Date.parse(lastRun) >= CI_IDLE_DAYS * DAY;
	const inWindow = sorted
		.filter((run) => Date.parse(run.created_at) >= since)
		.map((run) => ({ run, outcome: outcomeOf(run) }));
	const decisive = inWindow.filter(({ outcome }) => outcome === "success" || outcome === "failure");
	const recent = decisive.slice(0, CI_RECENT);
	let streak = 0;
	for (const item of recent) {
		if (item.outcome !== "failure") break;
		streak++;
	}
	const failures = recent.filter((item) => item.outcome === "failure").length;
	let flips = 0;
	for (let i = 1; i < recent.length; i++)
		if (recent[i]?.outcome !== recent[i - 1]?.outcome) flips++;
	const lastSuccess = decisive.find((item) => item.outcome === "success")?.run.created_at ?? null;
	const chronic = recent.length >= CI_CHRONIC_MIN && failures / recent.length >= CI_CHRONIC_RATE;
	const verdict: Verdict =
		inactive || !recent.length
			? "idle"
			: streak > 0 && (streak >= CI_BROKEN_STREAK || chronic)
				? "broken"
				: failures
					? "flaky"
					: "healthy";
	const reason =
		verdict === "idle"
			? inactive
				? `${CI_IDLE_DAYS} 天没有运行`
				: `${CI_WINDOW_DAYS} 天内没有判定结果`
			: verdict === "broken"
				? streak >= CI_BROKEN_STREAK
					? `连续 ${streak} 次失败`
					: `近 ${recent.length} 次失败 ${failures} 次`
				: verdict === "flaky"
					? recent.length === 1
						? "仅 1 次判定且失败，样本不足"
						: streak
							? "最近一次失败"
							: `近 ${recent.length} 次判定失败 ${failures} 次`
					: `近 ${recent.length} 次全部成功`;
	return {
		verdict,
		reason,
		streak,
		failingSince: streak ? (recent[streak - 1]?.run.created_at ?? null) : null,
		lastSuccess,
		lastRun,
		decided: recent.length,
		failures,
		rate: recent.length ? (recent.length - failures) / recent.length : null,
		flips,
		recurring: verdict === "flaky" && failures > 1,
		brokenBy:
			verdict !== "broken"
				? null
				: streak >= CI_BROKEN_STREAK
					? ("streak" as const)
					: ("chronic" as const),
		pending: inWindow.filter((item) => item.outcome === "pending").length,
		recent: inWindow.slice(0, CI_RECENT).map(({ run, outcome }) => ({
			outcome,
			at: run.created_at,
			id: run.id,
			event: run.event,
			branch: run.head_branch,
		})),
	};
}
export type StreamHealth = ReturnType<typeof classifyStream>;

export function releaseHealth(
	releases: CiRelease[],
	pipeline: { verdict: Verdict; streak: number } | null,
	now: string,
) {
	const published = releases
		.filter((r): r is CiRelease & { published_at: string } => !r.draft && r.published_at !== null)
		.sort((a, b) => b.published_at.localeCompare(a.published_at));
	const days = (a: string, b: string) =>
		Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / DAY);
	const gaps = published
		.slice(0, -1)
		.map((r, i) =>
			days((published[i + 1] as CiRelease & { published_at: string }).published_at, r.published_at),
		);
	const sorted = [...gaps].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	const latest = published[0];
	return {
		latest: latest?.tag_name ?? null,
		latestAt: latest?.published_at ?? null,
		ageDays: latest ? days(latest.published_at, now) : null,
		cadenceDays: sorted.length
			? sorted.length % 2
				? (sorted[mid] as number)
				: ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2
			: null,
		count: published.length,
		recent30: published.filter(
			(r) => Date.parse(r.published_at) >= Date.parse(now) - CI_WINDOW_DAYS * DAY,
		).length,
		pipeline: (pipeline?.verdict ?? "none") as Verdict | "none",
		pipelineStreak: pipeline?.streak ?? 0,
	};
}

export type CiEntry = {
	repo: string;
	fetched_at: string;
	truncated: boolean;
	runs: CiRun[];
	default_branch?: string;
	releases?: CiRelease[] | null;
};
const RANK: Record<Verdict | "unknown", number> = {
	broken: 0,
	flaky: 1,
	healthy: 2,
	idle: 3,
	unknown: 4,
};

const BOT_WORKFLOW = "Dependabot 更新任务";
export function workflowName(run: Pick<CiRun, "name" | "event">): string {
	if (run.event === "dynamic" || / - Update #\d+$/.test(run.name)) return BOT_WORKFLOW;
	return run.name.replace(/\s+#?\d{2,}$/, "").trim() || "未命名工作流";
}
type Scope = "main" | "branch" | "bot";
const SCOPE_RANK: Record<Scope, number> = { main: 0, branch: 1, bot: 2 };

function laneOf(run: CiRun, main: string | undefined) {
	const workflow = workflowName(run);
	const scope: Scope =
		workflow === BOT_WORKFLOW
			? "bot"
			: main && run.head_branch === main && !run.event.startsWith("pull_request")
				? "main"
				: "branch";
	return { workflow, scope, branch: scope === "bot" ? (main ?? null) : run.head_branch };
}

export function ciReport(entries: CiEntry[], now: string) {
	const since = Date.parse(now) - CI_WINDOW_DAYS * DAY;
	const end = Date.parse(now.slice(0, 10));
	const daily = Array.from({ length: CI_WINDOW_DAYS }, (_, i) => ({
		x: new Date(end - (CI_WINDOW_DAYS - 1 - i) * DAY).toISOString().slice(0, 10),
		success: 0,
		failure: 0,
		other: 0,
	}));
	const dayIndex = new Map(daily.map((d, i) => [d.x, i]));
	const streams: Array<
		{ repo: string; workflow: string; branch: string | null; scope: Scope } & StreamHealth
	> = [];
	const repos = entries.map((entry) => {
		const lanes = new Map<
			string,
			{ workflow: string; branch: string | null; scope: Scope; runs: CiRun[] }
		>();
		let nonDefaultBranchFailures = 0;
		for (const run of entry.runs) {
			const lane = laneOf(run, entry.default_branch);
			const outcome = outcomeOf(run);
			const inWindow = Date.parse(run.created_at) >= since;
			if (lane.scope !== "bot" && outcome !== "pending") {
				const slot = daily[dayIndex.get(run.created_at.slice(0, 10)) ?? -1];
				if (slot) slot[outcome]++;
			}
			if (lane.scope === "branch") {
				if (!inWindow) continue;
				if (outcome === "failure") nonDefaultBranchFailures++;
			}
			const key = JSON.stringify([lane.workflow, lane.scope, lane.branch]);
			const slot = lanes.get(key) ?? { ...lane, runs: [] };
			slot.runs.push(run);
			lanes.set(key, slot);
		}
		const own = [...lanes.values()].map(({ runs, ...lane }) => ({
			repo: entry.repo,
			...lane,
			...classifyStream(runs, now),
		}));
		const main = own.filter((s) => s.scope === "main");
		const count = (v: Verdict) => main.filter((s) => s.verdict === v).length;
		const verdict: Verdict | "unknown" = !main.length
			? "unknown"
			: count("broken")
				? "broken"
				: count("flaky")
					? "flaky"
					: count("healthy")
						? "healthy"
						: "idle";
		const pipeline =
			main
				.filter((s) => /release|publish|deploy|cd\b/i.test(s.workflow))
				.sort((a, b) => RANK[a.verdict] - RANK[b.verdict])[0] ?? null;
		const decided = main.reduce((n, s) => n + s.decided, 0);
		const failed = main.reduce((n, s) => n + s.failures, 0);
		streams.push(...own);
		return {
			repo: entry.repo,
			verdict,
			brokenWorkflows: count("broken"),
			flakyWorkflows: count("flaky"),
			healthyWorkflows: count("healthy"),
			idleWorkflows: count("idle"),
			totalWorkflows: main.length,
			nonDefaultBranchStreams: own.filter((s) => s.scope === "branch").length,
			nonDefaultBranchFailures,
			botStreams: own.filter((s) => s.scope === "bot").length,
			rate: decided ? (decided - failed) / decided : null,
			lastRun:
				main
					.map((s) => s.lastRun ?? "")
					.sort()
					.at(-1) || null,
			fetched_at: entry.fetched_at,
			truncated: entry.truncated,
			release: entry.releases ? releaseHealth(entry.releases, pipeline, now) : null,
		};
	});
	streams.sort(
		(a, b) =>
			RANK[a.verdict] - RANK[b.verdict] ||
			SCOPE_RANK[a.scope] - SCOPE_RANK[b.scope] ||
			b.streak - a.streak ||
			a.repo.localeCompare(b.repo) ||
			a.workflow.localeCompare(b.workflow) ||
			(a.branch ?? "").localeCompare(b.branch ?? ""),
	);
	repos.sort(
		(a, b) =>
			RANK[a.verdict] - RANK[b.verdict] ||
			b.brokenWorkflows - a.brokenWorkflows ||
			a.repo.localeCompare(b.repo),
	);
	const main = streams.filter((s) => s.scope === "main");
	const tally = (v: Verdict) => main.filter((s) => s.verdict === v).length;
	const repoTally = (v: Verdict | "unknown") => repos.filter((r) => r.verdict === v).length;
	return {
		streams,
		repos,
		daily,
		totals: {
			brokenWorkflows: tally("broken"),
			flakyWorkflows: tally("flaky"),
			recurringWorkflows: main.filter((s) => s.recurring).length,
			healthyWorkflows: tally("healthy"),
			idleWorkflows: tally("idle"),
			brokenRepos: repoTally("broken"),
			flakyRepos: repoTally("flaky"),
			healthyRepos: repoTally("healthy"),
			idleRepos: repoTally("idle"),
			unknownRepos: repoTally("unknown"),
			totalRepos: repos.length,
			totalWorkflows: main.length,
			nonDefaultBranchStreams: streams.filter((s) => s.scope === "branch").length,
			nonDefaultBranchFailures: repos.reduce((n, r) => n + r.nonDefaultBranchFailures, 0),
			botStreams: streams.filter((s) => s.scope === "bot").length,
			truncatedRepos: entries.filter((e) => e.truncated).length,
		},
	};
}
export type CiReport = ReturnType<typeof ciReport>;
export type CiReportResponse = CiReport & {
	freshness?: SnapshotFreshness;
	account_id: string;
	fetched_at: string;
	truncated: boolean;
	now: string;
	unsaved: string[];
};
