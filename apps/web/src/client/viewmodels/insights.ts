import type { SnapshotFreshness } from "../../lib/snapshot-freshness";
import { reviewState } from "./boards";
import { loadFocusSources } from "./focus";
import { shortRepo, weeklySeries } from "./overview";
import { getRepositoryScope, scopedResource } from "./scope";
import { loadKind } from "./snapshot";
import {
	type IssueRow,
	type IssuesSnapshot,
	loadIssues,
	loadPulls,
	type PullRow,
	type PullsSnapshot,
} from "./work-items";

export type Health = "strong" | "watch" | "risky";

export type InsightAlert = {
	name_with_owner: string;
	source: string;
	severity: string;
	summary: string;
	url: string;
};

export type InsightRow = {
	name_with_owner: string;
	open_issue_count: number;
	days_since_push: number;
	health: Health;
	alerts: InsightAlert[];
	opportunities: string[];
};

export type InsightsSnapshot = {
	freshness?: SnapshotFreshness;
	account_id: string;
	fetched_at: string;
	truncated: boolean;
	alerts_incomplete: boolean;
	insights: InsightRow[];
};

export type ChartPoint = { x: string; y: number; y2?: number };
export type NamedValue = { name: string; value: number };

export type InsightsCharts = {
	issueCount: number;
	prCount: number;
	reposWithIssues: number;
	reposWithPrs: number;
	reposWithBoth: number;
	reposQuiet: number;
	strongCount: number;
	watchCount: number;
	riskyCount: number;
	staleCount: number;
	draftCount: number;
	reviewRequiredCount: number;
	changesRequestedCount: number;
	approvedCount: number;
	workloadByRepo: ChartPoint[];
	coverage: NamedValue[];
	health: NamedValue[];
	prStatus: NamedValue[];
	activity: ChartPoint[];
	freshness: ChartPoint[];
};

export type InsightsBoard = {
	insights: InsightsSnapshot;
	issues: IssuesSnapshot | null;
	pulls: PullsSnapshot | null;
	ci: Awaited<ReturnType<typeof loadFocusSources>>["ci"];
};

const WORKLOAD_LIMIT = 8;
const ACTIVITY_WEEKS = 8;

function tally(rows: { name_with_owner: string }[]): Map<string, number> {
	const counts = new Map<string, number>();
	for (const row of rows) {
		counts.set(row.name_with_owner, (counts.get(row.name_with_owner) ?? 0) + 1);
	}
	return counts;
}

const named = (entries: [string, number][]): NamedValue[] =>
	entries.filter(([, value]) => value > 0).map(([name, value]) => ({ name, value }));

function freshnessBars(rows: InsightRow[]): ChartPoint[] {
	const bands: [number, string][] = [
		[7, "7 天内"],
		[30, "30 天内"],
		[90, "90 天内"],
		[Number.POSITIVE_INFINITY, "更久"],
	];
	const bars = bands.map(([, x]) => ({ x, y: 0 }));
	for (const row of rows) {
		const idx = bands.findIndex(([limit]) => row.days_since_push <= limit);
		const bar = bars[idx < 0 ? bars.length - 1 : idx];
		if (bar) bar.y += 1;
	}
	return bars;
}

export function buildInsightsCharts(
	rows: InsightRow[],
	issues: IssueRow[] | null,
	pulls: PullRow[] | null,
	fetchedAt: string,
): InsightsCharts {
	const issueMap = issues
		? tally(issues)
		: new Map(rows.map((row) => [row.name_with_owner, row.open_issue_count]));
	const prMap = pulls ? tally(pulls) : new Map<string, number>();
	const names = [
		...new Set([
			...rows.map((r) => r.name_with_owner),
			...(issues ?? []).map((r) => r.name_with_owner),
			...(pulls ?? []).map((r) => r.name_with_owner),
		]),
	];
	const shortCounts = new Map<string, number>();
	for (const name of names) {
		const short = shortRepo(name);
		shortCounts.set(short, (shortCounts.get(short) ?? 0) + 1);
	}
	const workload: { name: string; y: number; y2: number }[] = [];
	let reposWithIssues = 0;
	let reposWithPrs = 0;
	let reposWithBoth = 0;
	let reposQuiet = 0;
	for (const name of names) {
		const y = issueMap.get(name) ?? 0;
		const y2 = prMap.get(name) ?? 0;
		if (y > 0 && y2 > 0) reposWithBoth += 1;
		else if (y > 0) reposWithIssues += 1;
		else if (y2 > 0) reposWithPrs += 1;
		else reposQuiet += 1;
		if (y + y2 > 0) workload.push({ name, y, y2 });
	}
	workload.sort((a, b) => b.y + b.y2 - (a.y + a.y2) || a.name.localeCompare(b.name));
	const rest = workload.slice(WORKLOAD_LIMIT);
	const workloadByRepo: ChartPoint[] = workload.slice(0, WORKLOAD_LIMIT).map((row) => {
		const short = shortRepo(row.name);
		return { x: (shortCounts.get(short) ?? 0) > 1 ? row.name : short, y: row.y, y2: row.y2 };
	});
	if (rest.length > 0) {
		workloadByRepo.push({
			x: "其他",
			y: rest.reduce((sum, row) => sum + row.y, 0),
			y2: rest.reduce((sum, row) => sum + row.y2, 0),
		});
	}

	const healthCounts = { strong: 0, watch: 0, risky: 0 };
	let staleCount = 0;
	for (const row of rows) {
		healthCounts[row.health] += 1;
		if (row.days_since_push >= 90) staleCount += 1;
	}
	const prCounts = { draft: 0, required: 0, changes: 0, approved: 0, none: 0 };
	for (const row of pulls ?? []) prCounts[reviewState(row)] += 1;

	const issueWeeks = weeklySeries(issues ?? [], (r) => r.created_at, fetchedAt, ACTIVITY_WEEKS);
	const pullWeeks = weeklySeries(pulls ?? [], (r) => r.created_at, fetchedAt, ACTIVITY_WEEKS);

	return {
		issueCount: [...issueMap.values()].reduce((a, b) => a + b, 0),
		prCount: [...prMap.values()].reduce((a, b) => a + b, 0),
		reposWithIssues,
		reposWithPrs,
		reposWithBoth,
		reposQuiet,
		strongCount: healthCounts.strong,
		watchCount: healthCounts.watch,
		riskyCount: healthCounts.risky,
		staleCount,
		draftCount: prCounts.draft,
		reviewRequiredCount: prCounts.required,
		changesRequestedCount: prCounts.changes,
		approvedCount: prCounts.approved,
		workloadByRepo,
		coverage: named([
			["仅 Issue", reposWithIssues],
			["仅 PR", reposWithPrs],
			["两者都有", reposWithBoth],
			["暂无", reposQuiet],
		]),
		health: named([
			["健康", healthCounts.strong],
			["观察", healthCounts.watch],
			["风险", healthCounts.risky],
		]),
		prStatus: named([
			["草稿", prCounts.draft],
			["待审查", prCounts.required],
			["需修改", prCounts.changes],
			["已批准", prCounts.approved],
			["未标记", prCounts.none],
		]),
		activity: issueWeeks.map((point, index) => ({
			x: point.x,
			y: point.y,
			y2: pullWeeks[index]?.y ?? 0,
		})),
		freshness: freshnessBars(rows),
	};
}

export const loadInsights = (
	scope = getRepositoryScope(),
): Promise<InsightsSnapshot | { missing: true }> =>
	loadKind<InsightsSnapshot>(scopedResource("insights", scope));

export async function loadInsightsBoard(
	scope = getRepositoryScope(),
): Promise<InsightsBoard | { missing: true }> {
	const [insights, issuesSnap, pullsSnap, focus] = await Promise.all([
		loadInsights(scope),
		loadIssues(scope),
		loadPulls(scope),
		loadFocusSources(scope),
	]);
	if ("missing" in insights) return insights;
	return {
		insights,
		issues: "missing" in issuesSnap ? null : issuesSnap,
		pulls: "missing" in pullsSnap ? null : pullsSnap,
		...focus,
	};
}

const HEALTH_RANK: Record<Health, number> = { risky: 0, watch: 1, strong: 2 };
export function pushAge(days: number): string {
	if (days >= 9999) return "无推送";
	if (days >= 365) return `${Math.floor(days / 365)} 年`;
	return days === 0 ? "今天" : `${days} 天`;
}

/** Every repository as one tile, riskiest first, with the rules that put it there. */
export function healthTiles(rows: InsightRow[]) {
	return rows
		.map((row) => {
			const reasons: string[] = [];
			const extra: string[] = [];
			if (row.days_since_push >= 30) reasons.push(`${row.days_since_push} 天未推送`);
			if (row.alerts.length) {
				const high = row.alerts.some((a) => a.severity === "high" || a.severity === "critical");
				reasons.push(`${row.alerts.length} 个告警${high ? "（含高危）" : ""}`);
				extra.push(`${row.alerts.length} 告警`);
			}
			if (row.open_issue_count >= 20) {
				reasons.push(`${row.open_issue_count} 个 open Issue`);
				extra.push(`${row.open_issue_count} Issue`);
			}
			return {
				caption: [pushAge(row.days_since_push), ...extra.slice(0, 1)].join(" · "),
				name: row.name_with_owner,
				short: shortRepo(row.name_with_owner),
				health: row.health,
				days: row.days_since_push,
				issues: row.open_issue_count,
				reasons,
			};
		})
		.sort(
			(a, b) =>
				HEALTH_RANK[a.health] - HEALTH_RANK[b.health] ||
				b.days - a.days ||
				b.issues - a.issues ||
				a.name.localeCompare(b.name),
		);
}
