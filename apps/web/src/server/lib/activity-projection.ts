import type {
	ActivityCoverage,
	ActivityIssue,
	ActivityPr,
	ActivityRepo,
	ActivityRun,
	ActivitySnapshot,
	ActivityWindow,
} from "../../lib/activity-types";
import type {
	FactoryEvent,
	FactoryRepo,
	FactoryStreamData,
	FactoryWindow,
} from "../../lib/factory-types";

export const unknownActivity = (reason: string, truncated = false): ActivityCoverage => ({
	status: "unavailable",
	truncated,
	reason,
});

const RED_CONCLUSIONS = new Set(["failure", "timed_out", "action_required", "startup_failure"]);

function activityTotals(repos: ActivityRepo[]): ActivitySnapshot["totals"] {
	const sum = (stream: string, list: (repo: ActivityRepo) => unknown[] | null) =>
		repos.some((repo) => repo.coverage[stream]?.status !== "complete" || list(repo) === null)
			? null
			: repos.reduce((total, repo) => total + (list(repo)?.length ?? 0), 0);
	const merged = repos.flatMap((repo) => repo.prs.merged ?? []);
	const mergedTotal = sum("prs", (repo) => repo.prs.merged);
	const classified = repos.every(
		(repo) =>
			!repo.coverage.pr_classification || repo.coverage.pr_classification.status === "complete",
	);
	return {
		ci_runs: sum("actions", (repo) => repo.ci_runs),
		merged_prs: mergedTotal,
		dependency_prs:
			mergedTotal === null || !classified ? null : merged.filter((pr) => pr.dependency).length,
		other_prs:
			mergedTotal === null || !classified ? null : merged.filter((pr) => !pr.dependency).length,
		issues_opened: sum("issues", (repo) => repo.issues.opened),
		issues_closed: sum("issues", (repo) => repo.issues.closed),
		releases: sum(
			"releases",
			(repo) => repo.releases?.filter((event) => event.state !== "tag") ?? null,
		),
		red_default_branch: repos.some(
			(repo) =>
				repo.ci_runs === null ||
				repo.coverage.actions?.status !== "complete" ||
				repo.coverage.default_branch?.status !== "complete" ||
				repo.ci_runs.some(
					(run) => run.is_default_branch === null && RED_CONCLUSIONS.has(run.conclusion ?? ""),
				),
		)
			? null
			: repos.flatMap((repo) =>
					(repo.ci_runs ?? [])
						.filter((run) => run.is_default_branch && RED_CONCLUSIONS.has(run.conclusion ?? ""))
						.map((run) => ({ ...run, repo: repo.repo })),
				),
	};
}

type Metric = keyof ActivitySnapshot["totals"];
type Missing = {
	repo: string | null;
	metrics: Metric[];
	reason: "partial" | "unavailable" | "missing_evidence" | "omitted";
};
const NUMERIC_METRICS = [
	"ci_runs",
	"merged_prs",
	"dependency_prs",
	"other_prs",
	"issues_opened",
	"issues_closed",
	"releases",
] as const;
const METRICS = [...NUMERIC_METRICS, "red_default_branch"] as const;
const METRIC_STREAMS: Record<Metric, string[]> = {
	ci_runs: ["actions"],
	merged_prs: ["prs"],
	dependency_prs: ["prs", "pr_classification"],
	other_prs: ["prs", "pr_classification"],
	issues_opened: ["issues"],
	issues_closed: ["issues"],
	releases: ["releases"],
	red_default_branch: ["actions", "default_branch"],
};

export function readActivityTotals(
	repos: ActivityRepo[],
	membership = repos.map((repo) => repo.repo),
	unknownOmitted = false,
) {
	const missing: Missing[] = [];
	const perRepo = repos.map((repo) => {
		const totals = activityTotals([repo]);
		for (const metric of METRICS) {
			if (totals[metric] !== null) continue;
			const status = METRIC_STREAMS[metric]
				.map((stream) => repo.coverage[stream]?.status)
				.find((status) => status !== "complete");
			const reason = status === "partial" || status === "unavailable" ? status : "missing_evidence";
			const entry = missing.find((entry) => entry.repo === repo.repo && entry.reason === reason);
			if (entry) entry.metrics.push(metric);
			else missing.push({ repo: repo.repo, metrics: [metric], reason });
		}
		return totals;
	});
	const present = new Set(repos.map((repo) => repo.repo.toLowerCase()));
	for (const repo of membership)
		if (!present.has(repo.toLowerCase()))
			missing.push({ repo, metrics: [...METRICS], reason: "omitted" });
	if (unknownOmitted) missing.push({ repo: null, metrics: [...METRICS], reason: "omitted" });
	const empty = repos.length === 0 && membership.length === 0 && !unknownOmitted;
	const totals = activityTotals([]);
	for (const metric of NUMERIC_METRICS) {
		const available = perRepo.flatMap((total) => (total[metric] === null ? [] : [total[metric]]));
		totals[metric] =
			available.length || empty ? available.reduce((sum, value) => sum + value, 0) : null;
	}
	const red = perRepo.flatMap((total) =>
		total.red_default_branch === null ? [] : [total.red_default_branch],
	);
	totals.red_default_branch = red.length || empty ? red.flat() : null;
	return { totals, totals_partial: missing.length > 0, totals_coverage: { missing } };
}

type Saved = {
	data: FactoryStreamData;
	raw: Map<string, Record<string, unknown>>;
	snapshot: Record<string, unknown> | undefined;
};
export type ActivityInputs = Map<string, Saved>;

const inWindow = (at: string | null | undefined, window: FactoryWindow) =>
	typeof at === "string" &&
	Date.parse(at) >= Date.parse(window.since) &&
	Date.parse(at) <= Date.parse(window.until);

const itemInWindow = (item: FactoryEvent, window: FactoryWindow) =>
	[item.at, item.createdAt, item.closedAt, item.mergedAt].some((at) => inWindow(at, window));

function covers(window: FactoryWindow, ranges: FactoryWindow[]) {
	let cursor = Date.parse(window.since);
	for (const range of [...ranges].sort(
		(left, right) => Date.parse(left.since) - Date.parse(right.since),
	)) {
		if (Date.parse(range.since) > cursor) return false;
		cursor = Math.max(cursor, Date.parse(range.until) + 1);
	}
	return cursor > Date.parse(window.until);
}

type ActivityEvidenceData = Pick<FactoryStreamData, "runId" | "coverage" | "ranges"> & {
	next?: string | null;
};

export function activityEvidenceCoverage(
	stream: string,
	data: ActivityEvidenceData | null,
	repo: FactoryRepo | undefined,
	window: FactoryWindow,
): ActivityCoverage {
	if (!data || !repo) return unknownActivity("source_missing");
	const published = repo.coverage[stream as keyof FactoryRepo["coverage"]];
	const observation = published.observation ?? repo.observation;
	const sourceWindow = observation?.window ?? window;
	const source = {
		runId: data.runId,
		fetchedAt: data.coverage.fetchedAt,
		window: sourceWindow,
		completeWindows: data.ranges,
	};
	const unavailable = (reason: string) => ({ ...unknownActivity(reason), source });
	if (observation?.version !== undefined && data.runId !== observation.version)
		return unavailable("source_version_mismatch");
	if (
		Date.parse(sourceWindow.until) < Date.parse(window.since) ||
		Date.parse(sourceWindow.since) > Date.parse(window.until)
	)
		return unavailable("outside_activity_window");
	if (["pending", "unavailable"].includes(data.coverage.status))
		return unavailable(data.coverage.reason ?? "source_unavailable");
	const complete = data.coverage.status === "complete" && covers(window, data.ranges);
	const inventoryComplete = published?.inventoryComplete ?? data.coverage.inventoryComplete;
	return {
		status: complete ? "complete" : "partial",
		truncated:
			data.next !== null ||
			data.coverage.status === "limited" ||
			["latest_page_only", "incomplete_pagination"].includes(data.coverage.reason ?? ""),
		reason: complete ? null : (data.coverage.reason ?? "incomplete_window"),
		source,
		...(inventoryComplete === undefined ? {} : { inventoryComplete }),
	};
}

function evidence(
	repo: FactoryRepo | undefined,
	stream: string,
	inputs: ActivityInputs,
	window: FactoryWindow,
) {
	const saved = inputs.get(stream);
	const coverage = activityEvidenceCoverage(stream, saved?.data ?? null, repo, window);
	const available = Boolean(saved && coverage.status !== "unavailable");
	return {
		saved,
		coverage,
		all: available && saved ? saved.data.items : null,
		items:
			available && saved ? saved.data.items.filter((item) => itemInWindow(item, window)) : null,
	};
}

function metadata(item: FactoryEvent, saved: Saved | undefined) {
	const raw = saved?.raw.get(item.id);
	return item.updatedAt && raw?.updatedAt === item.updatedAt ? raw : undefined;
}

function labels(item: FactoryEvent, raw: Record<string, unknown> | undefined): string[] | null {
	if (item.labels) return item.labels;
	const rows = (raw?.labels as { nodes?: { name: string }[] } | undefined)?.nodes;
	return rows ? rows.map((row) => row.name) : null;
}

function dependency(item: FactoryEvent, tags: string[] | null) {
	return (
		item.dependency ??
		(/^(dependabot|renovate)(\[bot\])?$/i.test(item.author ?? "") ||
			(tags ?? []).some((label) => /dependenc/i.test(label)))
	);
}

function pullRequest(item: FactoryEvent, saved: Saved | undefined): ActivityPr {
	const raw = metadata(item, saved);
	return {
		...item,
		merged_at: item.mergedAt,
		merged_by: item.merged_by ?? null,
		base_ref: item.base_ref ?? (typeof raw?.baseRefName === "string" ? raw.baseRefName : null),
		bot: item.bot ?? /\[bot\]$/i.test(item.author ?? ""),
		dependency: dependency(item, labels(item, raw)),
	};
}

function issue(item: FactoryEvent, saved: Saved | undefined): ActivityIssue {
	return {
		...item,
		closed_by: item.closed_by ?? null,
		state_reason: item.state_reason ?? null,
		labels: labels(item, metadata(item, saved)) ?? [],
	};
}

function actionRunsByKey(saved: Saved | undefined) {
	const map = new Map<string, Record<string, unknown>>();
	const snapshot = saved?.snapshot;
	if (
		!snapshot?.coverage ||
		(snapshot.coverage as { fetchedAt?: string }).fetchedAt !== saved?.data.coverage.fetchedAt ||
		!Array.isArray(snapshot.runs)
	)
		return map;
	for (const row of snapshot.runs as Record<string, unknown>[]) {
		const key = `${String(row.id)}\0${String(row.created_at ?? "")}`;
		if (!map.has(key)) map.set(key, row);
	}
	return map;
}

function action(
	item: FactoryEvent,
	saved: Saved | undefined,
	runs: Map<string, Record<string, unknown>>,
	repo: FactoryRepo | undefined,
): ActivityRun {
	const raw = runs.get(`${item.id}\0${item.createdAt}`);
	const full = item.activityRun;
	const branch =
		full?.head_branch ?? (typeof raw?.head_branch === "string" ? raw.head_branch : null);
	const currentBranch =
		repo && repo.observation?.version === saved?.data.runId && repo.metadataAt ? repo.branch : null;
	return {
		id: Number(item.id),
		workflow_id: full?.workflow_id ?? null,
		workflow_name: full?.workflow_name ?? item.title,
		event: full?.event ?? (typeof raw?.event === "string" ? raw.event : null),
		head_branch: branch,
		head_sha: full?.head_sha ?? null,
		is_default_branch: branch && currentBranch ? branch === currentBranch : null,
		status: full?.status ?? item.state,
		conclusion: full?.conclusion ?? item.conclusion ?? null,
		run_attempt: full?.run_attempt ?? null,
		created_at: full?.created_at ?? item.createdAt,
		updated_at: full?.updated_at ?? item.updatedAt ?? null,
		run_started_at: full?.run_started_at ?? null,
		duration_s: full?.duration_s ?? null,
		html_url: full?.html_url ?? item.url,
		actor: full?.actor ?? null,
		path: full?.path ?? null,
	};
}

function openInventoryCoverage(
	base: ActivityCoverage,
	openItems: unknown[] | null,
	inventoryComplete: boolean | undefined,
): ActivityCoverage {
	return {
		...base,
		status:
			openItems === null ? "unavailable" : inventoryComplete === false ? "partial" : "complete",
		reason:
			openItems === null
				? base.reason
				: inventoryComplete === false
					? "open_inventory_incomplete"
					: null,
	};
}

export function projectActivityRepo(
	name: string,
	repo: FactoryRepo | undefined,
	inputs: ActivityInputs,
	window: ActivityWindow,
): ActivityRepo {
	const prs = evidence(repo, "prs", inputs, window);
	const issues = evidence(repo, "issues", inputs, window);
	const actions = evidence(repo, "actions", inputs, window);
	const releases = evidence(repo, "releases", inputs, window);
	const allPrs = prs.all?.map((item) => pullRequest(item, prs.saved)) ?? null;
	const allIssues = issues.all?.map((item) => issue(item, issues.saved)) ?? null;
	const runsByKey = actionRunsByKey(actions.saved);
	const ci = actions.items?.map((item) => action(item, actions.saved, runsByKey, repo)) ?? null;
	const deploy =
		ci?.filter((run) =>
			/\b(deploy|deployment|release|publish|pages)\b/i.test(
				`${run.workflow_name} ${run.path ?? ""}`,
			),
		) ?? null;
	const openPrs = allPrs?.filter((item) => item.state === "open") ?? null;
	const openIssues = allIssues?.filter((item) => item.state === "open") ?? null;
	const classification = (prs.items ?? []).every(
		(item) =>
			item.dependency !== undefined ||
			labels(item, metadata(item, prs.saved)) !== null ||
			dependency(item, null),
	);
	const coverage: Record<string, ActivityCoverage> = {
		prs: prs.coverage,
		"prs.opened": prs.coverage,
		"prs.merged": prs.coverage,
		"prs.closed": prs.coverage,
		issues: issues.coverage,
		"issues.opened": issues.coverage,
		"issues.closed": issues.coverage,
		actions: actions.coverage,
		releases: releases.coverage,
		tags: unknownActivity("tags_not_collected"),
		commits: unknownActivity("owner_commit_attribution_unavailable"),
		other_commits: unknownActivity("owner_commit_attribution_unavailable"),
		default_branch:
			ci?.every((run) => run.is_default_branch !== null) && actions.coverage.status === "complete"
				? actions.coverage
				: unknownActivity("default_branch_unverified"),
		pr_classification: classification
			? prs.coverage
			: { ...prs.coverage, status: "partial", reason: "dependency_labels_unavailable" },
		"snapshot.open_prs": openInventoryCoverage(
			prs.coverage,
			openPrs,
			repo?.coverage.prs?.inventoryComplete,
		),
		"snapshot.open_issues": openInventoryCoverage(
			issues.coverage,
			openIssues,
			repo?.coverage.issues?.inventoryComplete,
		),
		security: unknownActivity("security_snapshot_unavailable"),
		run: { status: "partial", truncated: false, reason: "owner_commit_attribution_unavailable" },
	};
	return {
		repo: name,
		ci_runs: ci,
		prs: {
			opened: allPrs?.filter((item) => inWindow(item.createdAt, window)) ?? null,
			merged: allPrs?.filter((item) => inWindow(item.mergedAt, window)) ?? null,
			closed: allPrs?.filter((item) => inWindow(item.closedAt, window)) ?? null,
		},
		issues: {
			opened: allIssues?.filter((item) => inWindow(item.createdAt, window)) ?? null,
			closed: allIssues?.filter((item) => inWindow(item.closedAt, window)) ?? null,
		},
		releases:
			releases.items?.filter((item) => item.state !== "draft" && inWindow(item.at, window)) ?? null,
		commits: { default: null, other: null, items: null },
		deploy: {
			runs: deploy,
			last_success_at:
				deploy
					?.filter((run) => run.conclusion === "success")
					.map((run) => run.updated_at ?? run.created_at)
					.filter((at): at is string => at !== null)
					.sort()
					.at(-1) ?? null,
		},
		snapshot: {
			open_prs: openPrs,
			open_issues:
				openIssues === null
					? null
					: {
							security: openIssues.filter((item) =>
								item.labels.some((label) => /security/i.test(label)),
							),
							dependency: openIssues.filter(
								(item) =>
									!item.labels.some((label) => /security/i.test(label)) &&
									dependency(item, item.labels),
							),
							other: openIssues.filter(
								(item) =>
									!item.labels.some((label) => /security/i.test(label)) &&
									!dependency(item, item.labels),
							),
						},
			dependabot: null,
			code_scanning: null,
		},
		coverage,
	};
}
