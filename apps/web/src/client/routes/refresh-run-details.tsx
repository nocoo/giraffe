import { Button, Link } from "@nocoo/basalt";
import { DescriptionList } from "@nocoo/basalt/components/description-list";
import { LayerCard } from "@nocoo/basalt/components/layer-card";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@nocoo/basalt/components/table";
import {
	AlertCircle,
	Check,
	ChevronRight,
	Circle,
	Clock3,
	ExternalLink,
	Info,
	LoaderCircle,
	Minus,
	Pause,
	Square,
} from "@nocoo/basalt/icons";
import type { RefreshDimension, RefreshRun } from "../../lib/refresh-types";
import { CandyBadge } from "../components/layout/candy-badge";
import { EmptyState } from "../components/layout/empty-state";
import { ProjectLabel } from "../components/layout/project-identity";
import { RefreshProgressBar, refreshStatusTone } from "../components/layout/refresh-fields";
import { formatCount, formatPreciseDate, NUM_CELL, NUM_HEAD } from "../lib/format";
import {
	canCancelRefresh,
	REFRESH_LABELS,
	type RefreshReason,
	type RefreshRepoRow,
	type RefreshStepStatus,
	refreshAccountRow,
	refreshActive,
	refreshCurrentStep,
	refreshFailureText,
	refreshProblemRepos,
	refreshProgressOf,
	refreshReasons,
	refreshRepoRows,
	refreshRequestNote,
	refreshRequestRows,
	refreshScopeLabel,
	refreshStatus,
	type refreshStepTiming,
	refreshTimingRows,
	refreshWindowLabel,
} from "../viewmodels/refresh";

const DIMENSION_SHORT: Record<RefreshDimension, string> = {
	commits: "提交",
	issues: "Issues",
	prs: "PRs",
	actions: "CI",
	releases: "发布",
	alerts: "告警",
};

const STEP_ICON = {
	complete: Check,
	partial: AlertCircle,
	running: LoaderCircle,
	pending: Circle,
	skipped: Minus,
	interrupted: Pause,
	failed: AlertCircle,
	unknown: Info,
};

const DIM_PILL_CLASS: Record<RefreshStepStatus, string> = {
	complete: "bg-basalt-primary/12 text-basalt-primary",
	partial: "bg-basalt-warning-tint text-basalt-warning",
	failed: "bg-basalt-danger-tint text-basalt-danger",
	running: "bg-basalt-primary/15 text-basalt-primary",
	pending: "bg-basalt-secondary text-basalt-muted-foreground",
	skipped: "bg-basalt-secondary text-basalt-muted-foreground",
	interrupted: "bg-basalt-secondary text-basalt-muted-foreground",
	unknown: "bg-basalt-secondary text-basalt-muted-foreground",
};

function stepIcon(status: RefreshStepStatus) {
	const Icon = STEP_ICON[status];
	return (
		<Icon
			aria-hidden="true"
			className={status === "running" ? "size-3.5 animate-spin" : "size-3.5"}
		/>
	);
}

function reasonGroups(run: RefreshRun) {
	const list = run.partialReasons ?? [];
	const account = list.filter((reason) => reason.repo === null).flatMap(refreshReasons);
	const repos = [...new Set(list.flatMap((reason) => (reason.repo ? [reason.repo] : [])))];
	const groups = [
		...(account.length ? [{ key: "account", label: "账号 / 页面", reasons: account }] : []),
		...repos.map((repo) => ({
			key: repo,
			label: repo,
			reasons: list.filter((reason) => reason.repo === repo).flatMap(refreshReasons),
		})),
	];
	if (!groups.length && run.errorCode)
		return [
			{
				key: "error",
				label: "运行错误",
				reasons: refreshReasons({ repo: null, codes: [run.errorCode] }),
			},
		];
	return groups;
}

function timingText(timing: ReturnType<typeof refreshStepTiming>): string | null {
	if (!timing) return null;
	const boundary = timing.finishedAt
		? `结束 ${formatPreciseDate(timing.finishedAt)}`
		: `开始 ${formatPreciseDate(timing.startedAt)} · 未完成`;
	return `${boundary} · 耗时 ${timing.durationLabel} · 尝试 ${timing.attempts} 次`;
}

function phaseBadgeClass(complete: boolean, warning: boolean, skipped: boolean) {
	if (warning) return "bg-basalt-warning-tint text-basalt-warning";
	if (complete && !skipped) return "bg-basalt-primary/12 text-basalt-primary";
	return "bg-basalt-secondary text-basalt-muted-foreground";
}

function ReasonList({ reasons, repo }: { reasons: RefreshReason[]; repo?: string }) {
	return (
		<ul className="space-y-2 text-xs">
			{reasons.map((reason) => (
				<li
					key={`${reason.dimension ?? "run"}:${reason.code}`}
					data-info={reason.informational || reason.dimension === null}
					className="flex flex-wrap items-center gap-x-2 gap-y-1 border-l-2 border-basalt-border pl-3"
				>
					<strong className="font-medium text-basalt-foreground">{reason.label}</strong>
					{reason.failures.map((failure) => (
						<span key={refreshFailureText(failure)} className="text-basalt-muted-foreground">
							{refreshFailureText(failure)}
						</span>
					))}
					{reason.informational && repo ? (
						<Button asChild size="sm" variant="secondary">
							<Link
								href={`https://github.com/${repo}/settings/security`}
								target="_blank"
								rel="noreferrer"
							>
								<ExternalLink className="size-3.5" aria-hidden="true" />去 GitHub 设置
							</Link>
						</Button>
					) : null}
				</li>
			))}
		</ul>
	);
}

function RepoRow({ row }: { row: RefreshRepoRow }) {
	const problems = row.reasons.length;
	return (
		<details
			className="group border-t border-basalt-border first:border-t-0"
			data-status={row.status}
			open={row.status === "running"}
		>
			<summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-3 text-sm hover:bg-basalt-secondary/60">
				<ChevronRight
					className="size-4 shrink-0 text-basalt-muted-foreground transition-transform group-open:rotate-90"
					aria-hidden="true"
				/>
				<span className="flex min-w-0 flex-1 flex-col">
					<strong className="truncate font-medium text-basalt-foreground">
						<ProjectLabel repo={row.repo} />
					</strong>
					<small className="text-xs text-basalt-muted-foreground">
						{row.label}
						{row.timing ? ` · 耗时 ${row.timing.durationLabel}` : ""}
						{problems ? ` · ${problems} 项原因` : ""}
					</small>
				</span>
				<span
					className="flex flex-wrap items-center gap-1"
					role="img"
					aria-label={`${row.repo} 各维度状态`}
				>
					{row.dimensions.map((dimension) => (
						<span
							key={dimension.dimension}
							data-state={dimension.state}
							title={dimension.label}
							className={`rounded-basalt-xs px-2 py-1 text-xs ${DIM_PILL_CLASS[dimension.state]}`}
						>
							{DIMENSION_SHORT[dimension.dimension]}
						</span>
					))}
				</span>
				<span className="text-xs tabular-nums text-basalt-muted-foreground">
					{row.dimensions.filter((dimension) => dimension.state === "complete").length} /{" "}
					{row.dimensions.length} 维度
				</span>
			</summary>
			<div className="space-y-2 border-t border-basalt-border/60 bg-basalt-secondary/30 px-4 py-3 text-xs">
				<ul className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
					{row.dimensions.map((dimension) => (
						<li
							key={dimension.dimension}
							data-state={dimension.state}
							className="flex flex-wrap items-baseline gap-2 rounded-basalt-md border border-basalt-border/60 bg-basalt-card px-3 py-2"
						>
							<strong className="font-medium text-basalt-foreground">
								{REFRESH_LABELS[dimension.dimension]}
							</strong>
							<span className="text-basalt-muted-foreground">
								{dimension.label.split(" · ")[1]}
							</span>
							{dimension.reasons.map((reason) => (
								<em
									key={`${reason.dimension ?? "run"}:${reason.code}`}
									className="not-italic text-basalt-warning"
								>
									{reason.label}
								</em>
							))}
						</li>
					))}
				</ul>
				{row.reasons.some((reason) => reason.dimension === null) ? (
					<p className="text-basalt-muted-foreground">
						{row.reasons
							.filter((reason) => reason.dimension === null)
							.map((reason) => reason.label)
							.join("；")}
					</p>
				) : null}
				{timingText(row.timing) ? (
					<p className="text-basalt-muted-foreground">{timingText(row.timing)}</p>
				) : null}
			</div>
		</details>
	);
}

export function RefreshRunDetails({
	run,
	now,
	onCancel,
	cancelling = false,
}: {
	run: RefreshRun;
	now: number;
	onCancel?: () => void;
	cancelling?: boolean;
}) {
	const progress = refreshProgressOf(run);
	const account = refreshAccountRow(run, now);
	const rows = refreshRepoRows(run, now);
	const requests = refreshRequestRows(run);
	const requestNote = refreshRequestNote(run);
	const groups = reasonGroups(run);
	const problems = refreshProblemRepos(run);
	const active = refreshActive(run);
	const cancelable = canCancelRefresh(run) && onCancel !== undefined;
	const timings = refreshTimingRows(run, now);
	const bProcessed = rows.filter(
		(row) => row.status === "complete" || row.status === "partial" || row.status === "unknown",
	).length;
	const bPartial = rows.filter((row) => row.status === "partial").length;
	const bInterrupted = rows.some((row) => row.status === "interrupted");
	const bStatus: RefreshStepStatus = rows.some((row) => row.status === "failed")
		? "failed"
		: rows.some((row) => row.status === "unknown")
			? "unknown"
			: !rows.length
				? "pending"
				: bProcessed === rows.length
					? bPartial
						? "partial"
						: "complete"
					: active
						? "running"
						: bInterrupted
							? "interrupted"
							: bProcessed
								? "partial"
								: "skipped";
	const legendItems = [
		...(progress.unknown > 0
			? [{ key: "unknown", icon: Info, label: `未记录 ${progress.unknown}`, color: "" }]
			: []),
		{
			key: "complete",
			icon: Check,
			label: `已完成 ${progress.complete}`,
			color: "text-basalt-primary",
		},
		{
			key: "partial",
			icon: AlertCircle,
			label: `部分 ${progress.partial}`,
			color: "text-basalt-warning",
		},
		{ key: "pending", icon: Clock3, label: `待处理 ${progress.pending}`, color: "" },
		{ key: "skipped", icon: Minus, label: `未完成 ${progress.skipped}`, color: "" },
	];
	return (
		<div className="grid min-w-0 grid-cols-1 gap-basalt-layout lg:grid-cols-2">
			<LayerCard className="lg:col-span-2" aria-label="本次刷新进度">
				<LayerCard.Body className="space-y-4">
					<div className="flex flex-wrap items-baseline justify-between gap-3">
						<div>
							<p className="text-xs text-basalt-muted-foreground">
								{refreshScopeLabel(run)} · {run.trigger === "scheduled" ? "每日自动" : "手动发起"}
							</p>
							<h3 className="text-base font-semibold text-basalt-foreground">
								{refreshStatus(run)} · {refreshWindowLabel(run)}
							</h3>
						</div>
						<div className="flex items-baseline gap-2 tabular-nums">
							<strong className="text-2xl font-semibold text-basalt-foreground">
								{progress.processed}
								<span className="text-sm font-normal text-basalt-muted-foreground">
									{" "}
									/ {progress.total}
								</span>
							</strong>
							<small className="text-xs text-basalt-muted-foreground">步已处理</small>
						</div>
					</div>
					<RefreshProgressBar run={run} label="本次刷新进度" includeUnknown />
					<div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums text-basalt-muted-foreground">
						{legendItems.map(({ key, icon: Icon, label, color }) => (
							<span key={key} data-status={key} className="inline-flex items-center gap-1">
								<Icon aria-hidden="true" className={`size-3.5 ${color}`} />
								{label}
							</span>
						))}
						<span className="ml-auto inline-flex items-center gap-1">
							<Clock3 aria-hidden="true" className="size-3.5" />
							耗时 {timings.at(-1)?.value ?? "—"}
						</span>
					</div>
					<p className="text-sm text-basalt-muted-foreground" role="status">
						{refreshCurrentStep(run)}
						{run.cancelRequested ? " · 已请求取消，当前步骤结束后停止。" : ""}
					</p>
					<ol className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2" aria-label="刷新阶段">
						<li className="flex items-start gap-3 rounded-basalt-md border border-basalt-border p-3">
							<span
								className={`mt-1 flex size-6 shrink-0 items-center justify-center rounded-basalt-full text-xs ${phaseBadgeClass(account.status === "complete", account.status === "partial" || account.status === "failed", account.status === "skipped")}`}
							>
								{stepIcon(account.status)}
							</span>
							<div className="min-w-0">
								<strong className="block text-sm font-medium text-basalt-foreground">
									A · 账号信息、贡献与仓库清单
								</strong>
								<small className="block text-xs text-basalt-muted-foreground">
									{account.label}
									{account.requests.graphql !== null || account.requests.rest !== null
										? ` · GraphQL ${account.requests.graphql ?? "—"} / REST ${account.requests.rest ?? "—"}`
										: ""}
									{account.note ? ` · ${account.note}` : ""}
									{timingText(account.timing) ? ` · ${timingText(account.timing)}` : ""}
								</small>
							</div>
						</li>
						<li className="flex items-start gap-3 rounded-basalt-md border border-basalt-border p-3">
							<span
								className={`mt-1 flex size-6 shrink-0 items-center justify-center rounded-basalt-full text-xs ${phaseBadgeClass(bStatus === "complete", bPartial > 0 || bStatus === "failed", rows.length > 0 && bProcessed === 0)}`}
							>
								{rows.length ? stepIcon(bStatus) : "2"}
							</span>
							<div className="min-w-0">
								<strong className="block text-sm font-medium text-basalt-foreground">
									B · 仓库串行刷新
								</strong>
								<small className="block text-xs text-basalt-muted-foreground">
									{bProcessed} / {rows.length} 个仓库已处理
									{bStatus === "failed"
										? " · 有仓库失败"
										: bStatus === "unknown"
											? " · 结果未记录"
											: ""}
									{bPartial ? ` · ${bPartial} 个部分完成` : ""}
									{active && run.phase === "repos" ? ` · 当前 ${refreshCurrentStep(run)}` : ""}
								</small>
							</div>
						</li>
					</ol>
					<DescriptionList columns={3} className="border-t border-basalt-border pt-3 tabular-nums">
						{timings.map((row) => (
							<DescriptionList.Item key={row.label} term={row.label}>
								{row.value}
							</DescriptionList.Item>
						))}
						<DescriptionList.Item term="状态">
							<CandyBadge tone={refreshStatusTone(run.status)}>{refreshStatus(run)}</CandyBadge>
						</DescriptionList.Item>
					</DescriptionList>
					{cancelable || run.cancelRequested ? (
						<div className="flex flex-wrap items-center justify-between gap-3 border-t border-basalt-border pt-3">
							<div>
								<strong className="block text-sm font-medium">
									{run.cancelRequested ? "已请求取消" : "结束本次刷新"}
								</strong>
								<p className="text-xs text-basalt-muted-foreground">
									已写入的观测和数据保留，不会回滚。
								</p>
							</div>
							{cancelable ? (
								<Button size="sm" variant="secondary" disabled={cancelling} onClick={onCancel}>
									<Square className="size-3.5" aria-hidden="true" />
									{cancelling ? "正在取消…" : "结束本次刷新"}
								</Button>
							) : null}
						</div>
					) : null}
				</LayerCard.Body>
			</LayerCard>
			<LayerCard aria-label="请求统计">
				<LayerCard.Header>
					<h3 className="text-sm font-medium">GitHub 请求 · A / B 拆分</h3>
				</LayerCard.Header>
				<LayerCard.Body>
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>阶段</TableHead>
								<TableHead className={NUM_HEAD}>GraphQL</TableHead>
								<TableHead className={NUM_HEAD}>REST</TableHead>
								<TableHead className={NUM_HEAD}>合计</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{requests.map((row) => (
								<TableRow key={row.key}>
									<TableCell>{row.label}</TableCell>
									<TableCell className={NUM_CELL}>
										{row.graphql === null ? "—" : formatCount(row.graphql)}
									</TableCell>
									<TableCell className={NUM_CELL}>
										{row.rest === null ? "—" : formatCount(row.rest)}
									</TableCell>
									<TableCell className={NUM_CELL}>
										{row.total === null ? "—" : formatCount(row.total)}
									</TableCell>
								</TableRow>
							))}
						</TableBody>
					</Table>
					{requestNote ? (
						<p className="mt-2 text-xs text-basalt-muted-foreground">{requestNote}</p>
					) : null}
				</LayerCard.Body>
			</LayerCard>
			<LayerCard aria-label="部分数据原因">
				<LayerCard.Header>
					<h3 className="text-sm font-medium">部分数据与原因</h3>
				</LayerCard.Header>
				<LayerCard.Body className="space-y-2">
					{groups.length ? (
						<>
							<p className="text-xs text-basalt-muted-foreground">
								{problems.length ? `${problems.length} 个范围需要关注` : "仅运行级原因"}
							</p>
							{groups.map((group, index) => (
								<details
									key={group.key}
									className="group rounded-basalt-md border border-basalt-border"
									open={index === 0}
								>
									<summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm">
										<AlertCircle
											className="size-4 shrink-0 text-basalt-warning"
											aria-hidden="true"
										/>
										<strong className="min-w-0 flex-1 truncate font-medium">{group.label}</strong>
										<span className="text-xs text-basalt-muted-foreground">
											{group.reasons.length} 项原因
										</span>
										<ChevronRight
											className="size-4 shrink-0 text-basalt-muted-foreground transition-transform group-open:rotate-90"
											aria-hidden="true"
										/>
									</summary>
									<div className="border-t border-basalt-border px-3 py-3">
										<ReasonList
											reasons={group.reasons}
											{...(group.key === "account" || group.key === "error"
												? {}
												: { repo: group.key })}
										/>
									</div>
								</details>
							))}
						</>
					) : (
						<p className="flex items-center gap-2 text-xs text-basalt-muted-foreground">
							<Info className="size-4 shrink-0" aria-hidden="true" />
							无异常原因。
						</p>
					)}
				</LayerCard.Body>
			</LayerCard>
			<section className="lg:col-span-2" aria-label="逐仓库刷新进度">
				<LayerCard>
					<LayerCard.Header divided={rows.length > 0}>
						<h3 className="text-base font-semibold">仓库进度 · A 之后的串行 B</h3>
					</LayerCard.Header>
					{rows.length ? (
						<div>
							{rows.map((row) => (
								<RepoRow key={row.repo} row={row} />
							))}
						</div>
					) : (
						<EmptyState
							icon={<Circle aria-hidden="true" />}
							title="还没有仓库进入 B"
							description="A 完成后，默认范围中的星标仓库与当日新仓库会逐个串行刷新。"
						/>
					)}
				</LayerCard>
			</section>
			<details className="rounded-basalt-md border border-basalt-border px-4 py-3 text-xs text-basalt-muted-foreground lg:col-span-2">
				<summary className="cursor-pointer font-medium text-basalt-foreground">运行信息</summary>
				<div className="mt-2 space-y-1">
					<p>
						运行编号 <code className="text-basalt-foreground">{run.id}</code> ·{" "}
						{run.trigger === "scheduled" ? "每日自动" : "手动"} · 账号{" "}
						<code className="text-basalt-foreground">{run.accountId}</code>
					</p>
					<p>
						观测窗口 {run.params.since} → {run.params.until}（{run.params.timezone}），维度{" "}
						{run.params.dimensions.map((dimension) => REFRESH_LABELS[dimension]).join("、")}
						{run.params.force ? " · 强制重采" : ""}
						{run.params.repo ? ` · 指定仓库 ${run.params.repo}` : ""}
					</p>
					<p>
						已处理 {run.completedRepos} / {run.repos.length} 个仓库 · 共 {formatCount(run.requests)}{" "}
						次请求
						{run.aReused ? " · A 复用当日账号数据" : ""}
						{run.errorCode ? ` · 错误代码 ${run.errorCode}` : ""}
					</p>
				</div>
			</details>
		</div>
	);
}
