import {
	REFRESH_DIMENSIONS,
	type RefreshDimension,
	type RefreshFailureDetail,
	type RefreshParams,
	type RefreshPartialReason,
	type RefreshStepTiming as RefreshPhaseTiming,
	type RefreshRun,
} from "../../lib/refresh-types";
import { apiGet, apiPost } from "../lib/api";
import { ApiError } from "../lib/error-ui";
import { DISPLAY_TIMEZONE, formatCount, formatPreciseDate } from "../lib/format";
import { coverageReasonLabel } from "./factory";
import { cacheGeneration, ensureSession, getActiveAccountId } from "./session";

export const REFRESH_LABELS: Record<RefreshDimension, string> = {
	commits: "提交",
	issues: "Issues",
	prs: "PRs",
	actions: "CI / Actions",
	releases: "发布",
	alerts: "依赖告警",
};

export type RefreshStepStatus =
	| "complete"
	| "partial"
	| "running"
	| "pending"
	| "skipped"
	| "interrupted"
	| "failed"
	| "unknown";

export type RefreshStepTiming = RefreshPhaseTiming & {
	durationSeconds: number | null;
	durationLabel: string;
	interrupted: boolean;
};

export type RefreshReason = {
	dimension: RefreshDimension | null;
	code: string;
	label: string;
	informational: boolean;
	failures: RefreshFailureDetail[];
};

export type RefreshDimensionRow = {
	dimension: RefreshDimension;
	label: string;
	state: RefreshStepStatus;
	reasons: RefreshReason[];
};

export type RefreshRepoRow = {
	repo: string;
	index: number;
	status: RefreshStepStatus;
	label: string;
	reasons: RefreshReason[];
	dimensions: RefreshDimensionRow[];
	timing: RefreshStepTiming | null;
};

export type RefreshAccountRow = {
	status: RefreshStepStatus;
	label: string;
	note: string | null;
	reasons: RefreshReason[];
	requests: { graphql: number | null; rest: number | null };
	timing: RefreshStepTiming | null;
};

export type RefreshRequestRow = {
	key: "a" | "b" | "total";
	label: string;
	graphql: number | null;
	rest: number | null;
	total: number | null;
};

export type RefreshProgress = {
	total: number;
	processed: number;
	complete: number;
	partial: number;
	unknown: number;
	pending: number;
	skipped: number;
	percent: number;
};

export type RefreshHistoryRow = {
	id: string;
	at: string;
	status: string;
	scope: string;
	duration: string;
	requests: string;
	problems: string;
	active: boolean;
};

export type RefreshState = Readonly<{
	accountId: string | null;
	run: RefreshRun | null;
	history: RefreshRun[];
	runs: RefreshRun[];
	loading: boolean;
	reading: boolean;
	historyLoading: boolean;
	historyLoaded: boolean;
	starting: boolean;
	cancelling: boolean;
	available: boolean;
	ready: boolean;
	error: string | null;
	historyError: string | null;
}>;

const RUN_STATUS_LABELS: Record<RefreshRun["status"], string> = {
	queued: "排队中",
	running: "刷新中",
	completed: "已完成",
	partial: "部分完成",
	failed: "刷新失败",
	cancelled: "已取消",
};

const STEP_STATUS_LABELS: Record<RefreshStepStatus, string> = {
	complete: "已完成",
	partial: "部分完成",
	running: "进行中",
	pending: "待刷新",
	skipped: "未执行",
	interrupted: "已中断",
	failed: "失败",
	unknown: "结果未记录",
};

const DIMENSION_STATE_LABELS: Record<RefreshStepStatus, string> = {
	complete: "已处理",
	partial: "部分",
	running: "读取中",
	pending: "待刷新",
	skipped: "未执行",
	interrupted: "已中断",
	failed: "未完成",
	unknown: "未记录",
};

const REASON_LABELS: Record<string, string> = {
	"catalog:incomplete": "仓库清单未完整获取",
	"contributions:unavailable": "贡献日历不可用",
	"issues:inventory_incomplete": "Issue 清单未完整",
	"prs:inventory_incomplete": "PR 清单未完整",
	"releases:latest_page_only": "仅获取到最新一页发布",
	"releases:incomplete_pagination": "发布分页信息缺失",
	"actions:filter_cap": "CI 运行结果达到搜索上限",
	"actions:github_error": "读取失败",
	"alerts:permission_denied": "无权限",
	"alerts:alerts_disabled": "未开启 Dependabot 告警，可在 GitHub 设置中启用",
	"alerts:code_scanning_disabled": "未开启 Code scanning，可在 GitHub 设置中启用",
	"dependencies:dependency_analysis_unavailable": "仓库未配置依赖分析，未采集依赖证据",
	dependency_analysis_unavailable: "仓库未配置依赖分析，未采集依赖证据",
	"collection:partial": "该步骤只获取到部分数据",
	"dependencies:unavailable": "依赖分析不可用",
	repository_cooldown: "仓库刷新冷却中",
	github_rate_limited: "GitHub 速率限制",
	github_error: "GitHub 请求失败",
	network_error: "网络请求失败",
	refresh_schema_cutover: "旧版刷新记录已停止执行",
};

const INFO_REASON_CODES = new Set([
	"alerts_disabled",
	"code_scanning_disabled",
	"dependency_analysis_unavailable",
]);

export function defaultRefreshParams(now = new Date(), timezone = DISPLAY_TIMEZONE): RefreshParams {
	const parts = Object.fromEntries(
		new Intl.DateTimeFormat("en-US", {
			timeZone: timezone,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
		})
			.formatToParts(now)
			.map(({ type, value }) => [type, value]),
	);
	const previous = new Date(`${parts.year}-${parts.month}-${parts.day}T12:00:00Z`);
	previous.setUTCDate(previous.getUTCDate() - 1);
	const yesterday = previous.toISOString().slice(0, 10);
	return {
		since: yesterday,
		until: yesterday,
		timezone,
		dimensions: [...REFRESH_DIMENSIONS],
		force: false,
	};
}

export function refreshTimezone(
	params: RefreshParams,
	timezone: string,
	now = new Date(),
): RefreshParams {
	try {
		const { since, until } = defaultRefreshParams(now, timezone);
		return { ...params, since, until, timezone };
	} catch {
		return { ...params, timezone };
	}
}

export function validateRefreshParams(params: RefreshParams, now = new Date()): string | null {
	const validDay = (day: string) =>
		/^\d{4}-\d{2}-\d{2}$/.test(day) &&
		Number.isFinite(Date.parse(day)) &&
		new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day;
	if (!validDay(params.since) || !validDay(params.until) || params.since > params.until) {
		return "请填写有效日期，开始日期不能晚于结束日期。";
	}
	try {
		new Intl.DateTimeFormat("en-US", { timeZone: params.timezone }).format();
	} catch {
		return "请填写有效的 IANA 时区，例如 Asia/Shanghai。";
	}
	if (params.until > defaultRefreshParams(now, params.timezone).until)
		return "只能刷新已结束的日期，不能选择今天或未来。";
	if ((Date.parse(params.until) - Date.parse(params.since)) / 86_400_000 >= 31)
		return "日期范围最多 31 个已结束的自然日。";
	if (
		!params.dimensions.length ||
		new Set(params.dimensions).size !== params.dimensions.length ||
		params.dimensions.some((dimension) => !REFRESH_DIMENSIONS.includes(dimension))
	)
		return "请选择非空且不重复的刷新维度。";
	if (
		params.repo !== undefined &&
		!/^(?!\.{1,2}\/)[A-Za-z0-9_.-]+\/(?!\.{1,2}$)[A-Za-z0-9_.-]+$/.test(params.repo)
	) {
		return "仓库应为 owner/name。";
	}
	return null;
}

export const refreshActive = (run: RefreshRun | null): boolean =>
	run?.status === "queued" || run?.status === "running";

export const canCancelRefresh = (run: RefreshRun | null): boolean =>
	run !== null && refreshActive(run) && !run.cancelRequested;

export const refreshStatus = (run: RefreshRun): string => RUN_STATUS_LABELS[run.status];

export function refreshProgress(run: RefreshRun): string {
	if (run.phase === "account") return "A · 账号信息、贡献趋势与仓库清单";
	if (run.phase === "repos") return `B · 仓库串行刷新 ${run.completedRepos} / ${run.repos.length}`;
	return "刷新结束";
}

export function refreshError(error: unknown): string {
	if (error instanceof ApiError) {
		if (error.code === "account_missing") return "请先在设置中连接 GitHub 账号。";
		if (error.code === "local_read_only") return "线上数据为只读，请切回 Local 后刷新。";
		if (error.code === "access_unauthorized") return "未通过 Access，请重新验证身份。";
		if (error.status === 404) return "刷新记录已不存在，请重新读取状态。";
		if (error.status === 409) return "刷新状态已变化，请重试读取状态后再操作。";
	}
	return "无法读取或启动刷新，请重试读取状态。";
}

const finite = (value: number | undefined | null): number | null =>
	typeof value === "number" && Number.isFinite(value) ? value : null;

function sumCounts(counts: { graphql: number; rest: number } | undefined | null): number | null {
	const graphql = finite(counts?.graphql);
	const rest = finite(counts?.rest);
	return graphql === null || rest === null ? null : graphql + rest;
}

const knownDimension = (value: string | null | undefined): RefreshDimension | null =>
	REFRESH_DIMENSIONS.includes(value as RefreshDimension) ? (value as RefreshDimension) : null;

const failureSource = (failure: RefreshFailureDetail): string =>
	failure.dimension ? `${failure.dimension}:${failure.code}` : failure.code;

function makeReason(source: string, failures: RefreshFailureDetail[]): RefreshReason {
	const [head, ...rest] = source.split(":");
	const dimension = knownDimension(head);
	const code = dimension ? rest.join(":") || "partial" : source;
	const explained = REASON_LABELS[source] ?? REASON_LABELS[code] ?? coverageReasonLabel(code);
	const bareCode = source.includes(":") ? source.slice(source.indexOf(":") + 1) : source;
	return {
		dimension,
		code,
		label: dimension ? `${REFRESH_LABELS[dimension]} · ${explained}` : explained,
		informational: INFO_REASON_CODES.has(bareCode),
		failures,
	};
}

export function refreshReasons(reason: RefreshPartialReason): RefreshReason[] {
	const allFailures = reason.failures ?? [];
	return [
		...reason.codes.map((source) =>
			makeReason(
				source,
				allFailures.filter((failure) => failureSource(failure) === source),
			),
		),
		...allFailures
			.filter((failure) => !reason.codes.includes(failureSource(failure)))
			.map((failure) => makeReason(failureSource(failure), [failure])),
	];
}

export function refreshFailureText(failure: RefreshFailureDetail): string {
	const dimension = knownDimension(failure.dimension);
	const parts = [
		failure.httpStatus !== null ? `HTTP ${failure.httpStatus}` : "",
		failure.dimension ? (dimension ? REFRESH_LABELS[dimension] : failure.dimension) : "",
		failure.graphqlType ? `GraphQL ${failure.graphqlType}` : "",
		failure.graphqlPath?.length ? failure.graphqlPath.join(".") : "",
	].filter(Boolean);
	return parts.length ? parts.join(" · ") : coverageReasonLabel(failure.code);
}

function elapsedSeconds(startedAt: string, finishedAt: string | null, now: number): number | null {
	const start = Date.parse(startedAt);
	const end = finishedAt ? Date.parse(finishedAt) : now;
	return Number.isFinite(start) && Number.isFinite(end) && end >= start
		? Math.floor((end - start) / 1000)
		: null;
}

export function formatRefreshDuration(seconds: number | null): string {
	if (seconds === null || !Number.isFinite(seconds)) return "—";
	if (seconds >= 3600)
		return `${Math.floor(seconds / 3600)} 小时 ${Math.floor((seconds % 3600) / 60)} 分钟`;
	if (seconds >= 60) return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
	return `${seconds} 秒`;
}

export const refreshDuration = (run: RefreshRun, now = Date.now()): number | null =>
	elapsedSeconds(run.createdAt, run.finishedAt, now);

export const refreshDurationLabel = (run: RefreshRun, now = Date.now()): string =>
	formatRefreshDuration(refreshDuration(run, now));

export function refreshStepTiming(
	timing: RefreshPhaseTiming | undefined | null,
	now = Date.now(),
): RefreshStepTiming | null {
	if (!timing) return null;
	const duration = elapsedSeconds(timing.startedAt, timing.finishedAt, now);
	return {
		...timing,
		durationSeconds: duration,
		durationLabel: formatRefreshDuration(duration),
		interrupted: timing.finishedAt === null,
	};
}

export function refreshScopeLabel(run: RefreshRun): string {
	if (run.params.lookbackDays !== undefined)
		return `历史回填 · 仅星标仓库 · ${run.params.lookbackDays} 天`;
	if (run.params.repo) return `单仓库 · ${run.params.repo}`;
	return run.trigger === "scheduled" ? "每日自动 · 默认范围" : "手动 · 默认范围";
}

export const refreshWindowLabel = (run: RefreshRun): string =>
	`${run.params.since} → ${run.params.until} · ${run.params.timezone}`;

export function refreshCurrentStep(run: RefreshRun): string {
	if (run.status === "queued") return "排队中 · A 账号信息";
	if (refreshActive(run) && run.phase === "account") return "A · 账号信息、贡献趋势与仓库清单";
	if (refreshActive(run) && run.phase === "repos") {
		const repo = run.repos[run.completedRepos];
		return `B · ${repo ?? "仓库"} · ${run.completedRepos + 1} / ${run.repos.length}`;
	}
	return run.phase === "account" ? "A 未完成" : `${refreshStatus(run)} · 刷新结束`;
}

function accountProcessed(run: RefreshRun): boolean {
	if (run.repos.length > 0) return true;
	if (run.phase === "done" && (run.status === "completed" || run.status === "partial")) return true;
	const timing = run.timings?.a;
	return (
		run.status === "cancelled" &&
		Boolean(timing?.finishedAt && (timing.attempts > 0 || timing.reused))
	);
}

const stepClock = (run: RefreshRun, now: number): number =>
	refreshActive(run) ? now : Date.parse(run.finishedAt ?? run.updatedAt);

export function refreshProgressOf(run: RefreshRun): RefreshProgress {
	const total = 1 + run.repos.length;
	const processed = Math.min(total, (accountProcessed(run) ? 1 : 0) + run.completedRepos);
	const accountPartial =
		accountProcessed(run) && run.partialReasons?.some((reason) => reason.repo === null);
	const doneRepos = new Set(run.repos.slice(0, run.completedRepos));
	const partialRepos = new Set(
		(run.partialReasons ?? []).flatMap((reason) =>
			reason.repo && doneRepos.has(reason.repo) ? [reason.repo] : [],
		),
	).size;
	const partial = Math.min(processed, (accountPartial ? 1 : 0) + partialRepos);
	const unknown = run.partialReasons ? 0 : processed;
	const terminal = !refreshActive(run);
	return {
		total,
		processed,
		complete: Math.max(0, processed - partial - unknown),
		partial,
		unknown,
		pending: terminal ? 0 : total - processed,
		skipped: terminal ? total - processed : 0,
		percent: Math.round((processed / total) * 100),
	};
}

export function refreshAccountRow(run: RefreshRun, now = Date.now()): RefreshAccountRow {
	const timing = refreshStepTiming(run.timings?.a, stepClock(run, now));
	const reasons = (run.partialReasons ?? [])
		.filter((reason) => reason.repo === null)
		.flatMap(refreshReasons);
	const status: RefreshStepStatus =
		run.status === "failed" && run.repos.length === 0
			? "failed"
			: reasons.length
				? "partial"
				: accountProcessed(run)
					? run.partialReasons
						? "complete"
						: "unknown"
					: refreshActive(run)
						? run.status === "queued"
							? "pending"
							: "running"
						: run.status === "cancelled" && timing?.startedAt
							? "interrupted"
							: "skipped";
	return {
		status,
		label: STEP_STATUS_LABELS[status],
		note: run.aReused ? "复用当日账号数据，0 次上游请求" : null,
		reasons,
		requests: {
			graphql: finite(run.requestBreakdown?.a?.graphql),
			rest: finite(run.requestBreakdown?.a?.rest),
		},
		timing,
	};
}

function repoStatus(
	run: RefreshRun,
	index: number,
	timing: RefreshStepTiming | null,
): RefreshStepStatus {
	if (index < run.completedRepos)
		return !run.partialReasons
			? "unknown"
			: run.partialReasons.some((reason) => reason.repo === run.repos[index])
				? "partial"
				: "complete";
	if (refreshActive(run))
		return run.phase === "repos" && index === run.completedRepos ? "running" : "pending";
	const attempted =
		Boolean(timing?.startedAt) ||
		Boolean(run.partialReasons?.some((reason) => reason.repo === run.repos[index]));
	if (attempted && run.status === "failed") return "failed";
	if (attempted && run.status === "cancelled") return "interrupted";
	return "skipped";
}

export function refreshRepoRows(run: RefreshRun, now = Date.now()): RefreshRepoRow[] {
	const timings = run.timings?.repos ?? [];
	const clock = stepClock(run, now);
	return run.repos.map((repo, index) => {
		const timing = refreshStepTiming(
			timings.find((entry) => entry.repo === repo),
			clock,
		);
		const status = repoStatus(run, index, timing);
		const reasons = (run.partialReasons ?? [])
			.filter((reason) => reason.repo === repo)
			.flatMap(refreshReasons);
		const hasCollectionReason = reasons.some((reason) => reason.dimension === null);
		return {
			repo,
			index,
			status,
			label: STEP_STATUS_LABELS[status],
			reasons,
			timing,
			dimensions: run.params.dimensions.map((dimension) => {
				const dimReasons = reasons.filter((reason) => reason.dimension === dimension);
				const state: RefreshStepStatus =
					status === "partial"
						? dimReasons.length || hasCollectionReason
							? "partial"
							: "complete"
						: status;
				return {
					dimension,
					label: `${REFRESH_LABELS[dimension]} · ${DIMENSION_STATE_LABELS[state]}`,
					state,
					reasons: dimReasons,
				};
			}),
		};
	});
}

export function refreshRequestRows(run: RefreshRun): RefreshRequestRow[] {
	const breakdown = run.requestBreakdown;
	return [
		{
			key: "a",
			label: "A · 账号",
			graphql: finite(breakdown?.a?.graphql),
			rest: finite(breakdown?.a?.rest),
			total: sumCounts(breakdown?.a),
		},
		{
			key: "b",
			label: "B · 仓库",
			graphql: finite(breakdown?.b?.graphql),
			rest: finite(breakdown?.b?.rest),
			total: sumCounts(breakdown?.b),
		},
		{
			key: "total",
			label: "合计",
			graphql: finite(breakdown?.graphql),
			rest: finite(breakdown?.rest),
			total: finite(breakdown?.total) ?? finite(run.requests),
		},
	];
}

export function refreshRequestNote(run: RefreshRun): string | null {
	const breakdown = run.requestBreakdown;
	if (!breakdown)
		return `这次运行只保存了共 ${formatCount(run.requests)} 次请求，没有记录 A/B 拆分。`;
	if (!breakdown.a || !breakdown.b)
		return "这次运行没有记录完整的 A/B 拆分，仅显示可确认的请求总数。";
	return null;
}

export function refreshTimingRows(
	run: RefreshRun,
	now = Date.now(),
): { label: string; value: string }[] {
	const timings = run.timings;
	const rows = [
		{ label: "开始", value: formatPreciseDate(timings?.queuedAt ?? run.createdAt) },
		{ label: "最后响应", value: formatPreciseDate(run.updatedAt) },
	];
	if (timings?.a?.startedAt)
		rows.push({ label: "A 开始", value: formatPreciseDate(timings.a.startedAt) });
	if (run.finishedAt) rows.push({ label: "结束", value: formatPreciseDate(run.finishedAt) });
	rows.push({ label: "耗时", value: refreshDurationLabel(run, now) });
	return rows;
}

export function refreshProblemRepos(run: RefreshRun): string[] {
	const repos = [
		...new Set((run.partialReasons ?? []).flatMap((reason) => (reason.repo ? [reason.repo] : []))),
	];
	return run.partialReasons?.some((reason) => reason.repo === null) ? ["账号", ...repos] : repos;
}

export function refreshHistoryRows(runs: RefreshRun[], now = Date.now()): RefreshHistoryRow[] {
	return runs.map((run) => {
		const problems = refreshProblemRepos(run);
		return {
			id: run.id,
			at: formatPreciseDate(run.createdAt),
			status: refreshStatus(run),
			scope: refreshScopeLabel(run),
			duration: refreshDurationLabel(run, now),
			requests: formatCount(run.requests),
			problems: !run.partialReasons ? "未记录" : problems.length ? problems.join("、") : "—",
			active: refreshActive(run),
		};
	});
}

export function mergeRefreshRun(
	previous: RefreshRun | null,
	run: RefreshRun | null,
): RefreshRun | null {
	if (!run || previous?.id !== run.id) return run;
	const snapshot =
		(refreshActive(run) && !refreshActive(previous)) ||
		Date.parse(run.updatedAt) < Date.parse(previous.updatedAt)
			? previous
			: run;
	return { ...snapshot, cancelRequested: previous.cancelRequested || run.cancelRequested };
}

export function mergeRefreshRuns(items: RefreshRun[], current: RefreshRun | null): RefreshRun[] {
	if (!current) return items;
	const index = items.findIndex((item) => item.id === current.id);
	if (index < 0) return [current, ...items];
	return items.map((item, position) =>
		position === index ? (mergeRefreshRun(item, current) ?? item) : item,
	);
}

const INITIAL_STATE: RefreshState = {
	accountId: null,
	run: null,
	history: [],
	runs: [],
	loading: true,
	reading: false,
	historyLoading: false,
	historyLoaded: false,
	starting: false,
	cancelling: false,
	available: true,
	ready: false,
	error: null,
	historyError: null,
};

export class RefreshViewModel {
	private state: RefreshState = INITIAL_STATE;
	private generation = cacheGeneration();
	private historyPending = false;
	private listeners = new Set<() => void>();
	private dataListeners = new Set<() => void>();

	getSnapshot = (): RefreshState => this.state;

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	subscribeData = (listener: () => void): (() => void) => {
		this.dataListeners.add(listener);
		return () => {
			this.dataListeners.delete(listener);
		};
	};

	private resetForAccount(accountId: string | null): void {
		this.generation = cacheGeneration();
		this.update({
			accountId,
			run: null,
			history: [],
			runs: [],
			loading: true,
			historyLoaded: false,
			available: true,
			ready: false,
			error: null,
			historyError: null,
		});
	}

	accountChanged = (): void => {
		this.resetForAccount(getActiveAccountId());
		void this.read();
	};

	private update(next: Partial<RefreshState>): void {
		this.state = { ...this.state, ...next };
		for (const listener of this.listeners) listener();
	}

	private accept(run: RefreshRun | null, history = this.state.history): void {
		const previous = this.state.run;
		const next = mergeRefreshRun(previous, run);
		const runs = mergeRefreshRuns(history, next);
		const syncedRun = next ? (runs.find((item) => item.id === next.id) ?? next) : null;
		const changed =
			syncedRun &&
			!refreshActive(syncedRun) &&
			!this.state.loading &&
			(syncedRun.id !== previous?.id || refreshActive(previous));
		this.update({ run: syncedRun, history, runs, error: null });
		if (changed) for (const listener of this.dataListeners) listener();
	}

	private async reject(error: unknown, generation: number): Promise<void> {
		if (cacheGeneration() !== generation) return;
		this.update({ error: refreshError(error), ready: false });
		if (
			error instanceof ApiError &&
			(error.code === "account_conflict" ||
				(error.status === 404 && error.code === "not_found" && refreshActive(this.state.run)))
		) {
			this.update({ run: null, history: [], runs: [], historyLoaded: false });
			try {
				await ensureSession();
			} catch (sessionError) {
				if (cacheGeneration() === generation && sessionError instanceof ApiError)
					this.update({ error: refreshError(sessionError) });
			}
		}
	}

	async read(): Promise<void> {
		if (this.state.reading || this.state.starting) return;
		this.update({ reading: true });
		let generation = cacheGeneration();
		try {
			const accountId = getActiveAccountId() ?? (await ensureSession());
			generation = cacheGeneration();
			if (this.generation !== generation || this.state.accountId !== accountId) {
				this.resetForAccount(accountId);
			}
			let run: RefreshRun | null;
			let history = this.state.history;
			if (this.state.run && refreshActive(this.state.run)) {
				run = await apiGet<RefreshRun>(`refresh-runs/${encodeURIComponent(this.state.run.id)}`);
			} else {
				const result = await apiGet<{ items: RefreshRun[]; collectionAvailable: boolean }>(
					"refresh-runs",
				);
				if (cacheGeneration() !== generation) return;
				if (result.items.some((item) => item.accountId !== accountId)) {
					throw new ApiError(409, "account_conflict", "account changed");
				}
				history = result.items;
				this.update({
					available: result.collectionAvailable,
					historyLoaded: true,
					historyError: null,
				});
				run = result.items.find(refreshActive) ?? null;
				if (!run) {
					try {
						run = await apiGet<RefreshRun>("refresh-runs/latest");
					} catch (error) {
						if (!(error instanceof ApiError && error.code === "snapshot_missing")) throw error;
					}
				}
			}
			if (cacheGeneration() !== generation) return;
			if (run && run.accountId !== accountId)
				throw new ApiError(409, "account_conflict", "account changed");
			this.accept(run, history);
			this.update({ ready: true });
		} catch (error) {
			await this.reject(error, generation);
		} finally {
			this.update({ reading: false });
			if (cacheGeneration() === generation) this.update({ loading: false });
			else void this.read();
		}
	}

	async loadHistory(): Promise<void> {
		if (this.state.historyLoading) {
			this.historyPending = true;
			return;
		}
		this.update({ historyLoading: true });
		const generation = cacheGeneration();
		const accountId = getActiveAccountId() ?? this.state.accountId;
		try {
			const body = await apiGet<{ items: RefreshRun[]; collectionAvailable: boolean }>(
				"refresh-runs",
			);
			if (generation !== cacheGeneration()) return;
			if (accountId && body.items.some((run) => run.accountId !== accountId)) {
				this.update({
					history: [],
					runs: this.state.run ? [this.state.run] : [],
					historyLoaded: false,
					historyError: "活动账号已变化，正在重新读取账号，请重试。",
				});
				await ensureSession();
				return;
			}
			const runs = mergeRefreshRuns(body.items, this.state.run);
			const syncedRun = this.state.run
				? (runs.find((item) => item.id === this.state.run?.id) ?? this.state.run)
				: null;
			this.update({
				run: syncedRun,
				history: body.items,
				runs,
				historyLoaded: true,
				historyError: null,
			});
		} catch (error) {
			if (generation !== cacheGeneration()) return;
			this.update({ historyError: refreshError(error) });
		} finally {
			this.update({ historyLoading: false });
			if (this.historyPending) {
				this.historyPending = false;
				void this.loadHistory();
			}
		}
	}

	async refreshAll(): Promise<void> {
		if (refreshActive(this.state.run)) {
			await Promise.all([this.read(), this.loadHistory()]);
		} else {
			await this.read();
		}
	}

	async cancel(): Promise<void> {
		const run = this.state.run;
		if (
			!run ||
			!refreshActive(run) ||
			run.cancelRequested ||
			this.state.cancelling ||
			this.state.starting
		)
			return;
		const generation = cacheGeneration();
		this.update({ cancelling: true, error: null });
		try {
			const next = await apiPost<RefreshRun>(`refresh-runs/${encodeURIComponent(run.id)}/cancel`);
			if (generation !== cacheGeneration()) return;
			if (next.accountId !== this.state.accountId)
				throw new ApiError(409, "account_conflict", "account changed");
			const current = this.state.run;
			if (!current || current.id !== run.id) return;
			this.accept(next);
		} catch (error) {
			const current = this.state.run;
			if (current && current.id === run.id) await this.reject(error, generation);
		} finally {
			this.update({ cancelling: false });
			if (generation !== cacheGeneration()) void this.read();
		}
	}

	async start(params: RefreshParams): Promise<void> {
		if (
			this.state.loading ||
			this.state.reading ||
			this.state.starting ||
			!this.state.ready ||
			!this.state.available ||
			refreshActive(this.state.run)
		)
			return;
		if (this.generation !== cacheGeneration()) {
			await this.read();
			return;
		}
		const invalid = validateRefreshParams(params);
		if (invalid) {
			this.update({ error: invalid });
			return;
		}
		const generation = cacheGeneration();
		this.update({ starting: true, error: null });
		try {
			const run = await apiPost<RefreshRun>("refresh-runs", params);
			if (generation !== cacheGeneration()) return;
			if (run.accountId !== this.state.accountId)
				throw new ApiError(409, "account_conflict", "account changed");
			this.accept(run);
		} catch (error) {
			await this.reject(error, generation);
		} finally {
			this.update({ starting: false });
			if (generation !== cacheGeneration()) void this.read();
		}
	}
}
