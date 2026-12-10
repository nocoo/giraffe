import { Button, Link, SegmentControl } from "@nocoo/basalt";
import { BAR_RADIUS } from "@nocoo/basalt/components/chart";
import { FilterBar } from "@nocoo/basalt/components/filter-bar";
import { LayerCard } from "@nocoo/basalt/components/layer-card";
import { SectionRule } from "@nocoo/basalt/components/section-rule";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@nocoo/basalt/components/table";
import {
	ArrowUpRight,
	CircleAlert,
	Clock3,
	Eye,
	GitBranch,
	ShieldCheck,
	Tag,
	Workflow,
} from "@nocoo/basalt/icons";
import { useMemo, useState } from "react";
import { CI_IDLE_DAYS, CI_RECENT } from "../../lib/ci-health";
import { CandyBadge } from "../components/layout/candy-badge";
import { ChartBrick } from "../components/layout/chart-brick";
import { TimeSeriesChart } from "../components/layout/charts";
import { INLINE_SEGMENT, SearchField, TableScroll } from "../components/layout/collection-chrome";
import { DataTimeSource } from "../components/layout/data-time";
import { EmptyState } from "../components/layout/empty-state";
import { HelpTooltip } from "../components/layout/help-tooltip";
import { IconLabel } from "../components/layout/icon-label";
import { CiSkeleton } from "../components/layout/page-skeleton";
import { ProjectLink } from "../components/layout/project-identity";
import { ShareBar } from "../components/layout/rank-bars";
import { RepositoryScopeFilter } from "../components/layout/repository-scope";
import { SnapshotPage, useSnapshotState } from "../components/layout/snapshot-page";
import {
	DATE_CELL,
	formatCount,
	formatDate,
	formatDayRange,
	NUM_CELL,
	NUM_HEAD,
} from "../lib/format";
import { PAGE_DESCRIPTIONS } from "../lib/navigation";
import {
	type CiStream,
	ciBuckets,
	ciFilterStreams,
	loadCi,
	releaseRows,
	runSummary,
	runTimeline,
} from "../viewmodels/ci";
import { daysAgo } from "../viewmodels/overview";

const TREND_COLORS = {
	success: "var(--color-basalt-chart-5)",
	failure: "hsl(var(--basalt-accent-8))",
	other: "var(--color-basalt-muted-foreground)",
	rate: "var(--color-basalt-chart-1)",
};

function CiTrend({
	daily,
}: {
	daily: readonly { x: string; success: number; failure: number; other: number }[];
}) {
	const data = daily.map((day, index) => {
		const window = daily.slice(Math.max(0, index - 6), index + 1);
		const success = window.reduce((n, d) => n + d.success, 0);
		const decisive = success + window.reduce((n, d) => n + d.failure, 0);
		return { ...day, rate: decisive ? success / decisive : null };
	});
	return (
		<TimeSeriesChart
			data={data}
			ariaLabel="近 30 天运行结果与成功率"
			size="factory-plot w-full"
			margin={{ top: 8, right: 16, bottom: 0, left: 16 }}
			barCategoryGap={2}
			legend={{
				shape: "bar",
				items: [
					{ key: "success", label: "成功", color: TREND_COLORS.success },
					{ key: "failure", label: "失败", color: TREND_COLORS.failure },
					{ key: "other", label: "取消 / 跳过", color: TREND_COLORS.other },
					{ key: "rate", label: "7 日成功率 · 右轴", color: TREND_COLORS.rate },
				],
			}}
			summary={
				<span className="sr-only">
					柱为每日完成运行次数（左轴），折线为截至当日 7 天的成功率（右轴）；成功率只计成功与失败。
				</span>
			}
			rightAxis={{ domain: [0, 1], tickFormatter: (value) => `${Math.round(value * 100)}%` }}
			tooltipTitle={(day) => formatDayRange(day.x)}
			tooltipRows={[
				{ label: "成功", color: TREND_COLORS.success, value: (d) => formatCount(d.success) },
				{ label: "失败", color: TREND_COLORS.failure, value: (d) => formatCount(d.failure) },
				{ label: "取消 / 跳过", color: TREND_COLORS.other, value: (d) => formatCount(d.other) },
				{
					label: "7 日成功率",
					color: TREND_COLORS.rate,
					value: (d) => (d.rate === null ? "无判定" : `${Math.round(d.rate * 100)}%`),
				},
			]}
			bars={[
				{
					key: "success",
					stackId: "outcome",
					color: TREND_COLORS.success,
					radius: BAR_RADIUS.vertical,
				},
				{ key: "failure", stackId: "outcome", color: TREND_COLORS.failure },
				{ key: "other", stackId: "outcome", color: TREND_COLORS.other },
			]}
			lines={[{ key: "rate", color: TREND_COLORS.rate }]}
		/>
	);
}

const VERDICT = {
	broken: { label: "持续失败", tone: "red", color: "hsl(var(--basalt-accent-8))" },
	flaky: { label: "偶发失败", tone: "amber", color: "var(--color-giraffe-yellow)" },
	healthy: { label: "稳定", tone: "green", color: "var(--color-basalt-chart-5)" },
	idle: { label: "无近期运行", tone: "gray", color: "var(--color-basalt-border)" },
	unknown: { label: "无默认分支判定", tone: "gray", color: "var(--color-basalt-border)" },
} as const;
const OUTCOME_COLOR = {
	success: "var(--color-basalt-chart-5)",
	failure: "hsl(var(--basalt-accent-8))",
	other: "var(--color-basalt-muted-foreground)",
	pending: "var(--color-giraffe-yellow)",
};
const RUN_SLOTS = Array.from({ length: CI_RECENT }, (_, slot) => slot);

export function CiPage() {
	const [snap] = useSnapshotState(loadCi);
	const [filters, setFilters] = useState({ verdict: "", repo: "", query: "" });
	const report = snap && !("missing" in snap) ? snap : null;
	const buckets = useMemo(() => (report ? ciBuckets(report.streams) : null), [report]);
	const streams = useMemo(
		() =>
			report
				? ciFilterStreams(
						report.streams.filter((s) => s.scope !== "bot"),
						filters,
					)
				: [],
		[report, filters],
	);
	const releases = useMemo(() => (report ? releaseRows(report.repos) : []), [report]);

	return (
		<SnapshotPage
			title="CI 与发布"
			description={PAGE_DESCRIPTIONS["/ci"]}
			state={snap}
			skeleton={<CiSkeleton label="加载 CI 状态" />}
			actions={(data) => (
				<>
					<DataTimeSource
						entries={[{ label: "CI 与发布", at: data.fetched_at, freshness: data.freshness }]}
					/>
					<RepositoryScopeFilter />
					{data.totals.truncatedRepos ? (
						<CandyBadge tone="amber">{data.totals.truncatedRepos} 个仓库运行记录已截断</CandyBadge>
					) : null}
					{data.unsaved.length ? (
						<CandyBadge tone="gray">{data.unsaved.length} 个仓库未采集</CandyBadge>
					) : null}
				</>
			)}
			scopeCount={(data) => data.repos.length + data.unsaved.length}
		>
			{(data) => {
				if (!buckets) return null;
				const t = data.totals;
				const recurring = buckets.watch.filter((s) => s.recurring);
				const oneOff = buckets.watch.filter((s) => !s.recurring);
				return (
					<>
						<ChartBrick
							title="运行结果与成功率"
							description="成功率仅计成功与失败，不含 Dependabot 更新任务。"
						>
							<CiTrend daily={data.daily} />
						</ChartBrick>
						<section
							className="giraffe-ci-summary"
							aria-label="CI 判定汇总"
							data-testid="ci-summary"
						>
							<div className="flex flex-wrap items-center gap-basalt-space-md">
								<h2 className="flex items-center gap-2 text-basalt-sm font-medium">
									<Workflow
										className="size-4 shrink-0 text-basalt-muted-foreground"
										strokeWidth={1.5}
										aria-hidden="true"
									/>
									CI 判定汇总
								</h2>
								<HelpTooltip label="CI 判定汇总说明">
									<p>
										汇总单位为默认分支工作流（{formatCount(t.totalWorkflows)} 条），仓库单独计数（
										{formatCount(t.totalRepos)} 个，其中 {formatCount(t.unknownRepos)}{" "}
										个无默认分支判定）。
									</p>
									<p>
										非默认分支 {formatCount(t.nonDefaultBranchStreams)} 条观察线、
										{formatCount(t.nonDefaultBranchFailures)} 次失败运行（近 30 天，含
										PR、标签和未知引用）， 不影响仓库和工作流健康。
									</p>
									<p>
										Dependabot 更新任务另计 {formatCount(t.botStreams)}{" "}
										条。基准时间采用已保存观测的时间 {formatDate(data.now)}。
									</p>
								</HelpTooltip>
							</div>
							<ShareBar
								label="默认分支工作流判定"
								legend={false}
								parts={(["broken", "flaky", "healthy", "idle"] as const).map((k) => ({
									key: k,
									label: VERDICT[k].label,
									value: t[`${k}Workflows`],
									color: VERDICT[k].color,
								}))}
							/>
							<dl>
								<Tile
									icon={CircleAlert}
									tone="broken"
									label="需要处理"
									value={t.brokenWorkflows}
									note={`${t.brokenRepos} 个仓库 · 默认分支持续失败`}
								/>
								<Tile
									icon={Eye}
									tone="flaky"
									label="继续观察"
									value={t.flakyWorkflows}
									note={`${t.flakyRepos} 个仓库 · ${t.recurringWorkflows} 条反复失败`}
								/>
								<Tile
									icon={ShieldCheck}
									tone="healthy"
									label="稳定"
									value={t.healthyWorkflows}
									note={`${t.healthyRepos} 个仓库 · 近 10 次全部成功`}
								/>
								<Tile
									icon={Workflow}
									tone="idle"
									label="无近期运行"
									value={t.idleWorkflows}
									note={`${t.idleRepos} 个仓库 · ${CI_IDLE_DAYS} 天无运行或无判定`}
								/>
							</dl>
						</section>

						<SectionRule
							title={
								<IconLabel
									icon={CircleAlert}
									hint={`仅默认分支：最新完成判定失败，且连续至少 2 次失败，或近 4 次以上判定中至少半数失败。最新完成判定成功即恢复；${CI_IDLE_DAYS} 天无运行归为空闲。`}
									hintLabel="需要处理说明"
								>
									需要处理
								</IconLabel>
							}
						>
							{buckets.act.length ? (
								<ul className="giraffe-ci-cards">
									{buckets.act.map((s) => (
										<StreamCard
											key={`${s.repo}:${s.workflow}:${s.scope}:${s.branch}`}
											s={s}
											now={data.now}
										/>
									))}
								</ul>
							) : (
								<p className="giraffe-ci-clear" role="status">
									没有持续失败的默认分支工作流。
								</p>
							)}
						</SectionRule>

						<div className="giraffe-overview" style={{ "--cols": 2 } as React.CSSProperties}>
							<ChartBrick
								title={`反复失败 · ${recurring.length}`}
								description="默认分支近 10 次判定失败超过 1 次，尚未达到持续失败阈值。"
							>
								<WatchList items={recurring} now={data.now} />
							</ChartBrick>
							<ChartBrick
								title={`偶发一次 · ${oneOff.length}`}
								description="默认分支近 10 次判定仅失败 1 次，且已恢复或尚未复发。"
							>
								<WatchList items={oneOff} now={data.now} muted />
							</ChartBrick>
						</div>

						<SectionRule
							title={
								<IconLabel
									icon={Workflow}
									hint="分支观察不计入健康汇总；右侧加框格为最新一次，淡灰为补位。"
									hintLabel="工作流与分支观察说明"
								>
									工作流与分支观察
								</IconLabel>
							}
							actions={
								<FilterBar label="工作流筛选">
									<SearchField
										value={filters.query}
										onValueChange={(query) => setFilters((f) => ({ ...f, query }))}
										label="搜索工作流"
										placeholder="仓库、工作流或分支"
									/>
									<SegmentControl
										legend="判定"
										className={INLINE_SEGMENT}
										value={filters.verdict || "all"}
										onValueChange={(v) =>
											setFilters((f) => ({ ...f, verdict: v === "all" ? "" : v }))
										}
										options={[
											{ value: "all", label: "全部" },
											{ value: "broken", label: "持续失败" },
											{ value: "recurring", label: "反复失败" },
											{ value: "flaky", label: "偶发" },
											{ value: "healthy", label: "稳定" },
										]}
									/>
								</FilterBar>
							}
						>
							<LayerCard>
								<LayerCard.Body className="p-0">
									<TableScroll label="工作流列表">
										<Table className="giraffe-data-table min-w-[860px]" data-testid="ci-list">
											<TableHeader>
												<TableRow>
													<TableHead data-grow>仓库 / 工作流</TableHead>
													<TableHead>判定</TableHead>
													<TableHead>最近 10 次 · 旧 → 新</TableHead>
													<TableHead className={NUM_HEAD}>成功率</TableHead>
													<TableHead className={NUM_HEAD}>最后运行</TableHead>
												</TableRow>
											</TableHeader>
											<TableBody>
												{streams.map((s) => (
													<TableRow key={`${s.repo}:${s.workflow}:${s.scope}:${s.branch}`}>
														<TableCell>
															<div className="flex min-w-0 items-start gap-2">
																<Workflow
																	className="mt-0.5 size-4 shrink-0 text-basalt-muted-foreground"
																	strokeWidth={1.5}
																	aria-hidden="true"
																/>
																<div className="min-w-0">
																	<ProjectLink
																		repo={s.repo}
																		className="font-medium text-basalt-foreground"
																	/>
																	<div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-basalt-muted-foreground">
																		<GitBranch
																			className="size-3.5 shrink-0"
																			strokeWidth={1.5}
																			aria-hidden="true"
																		/>
																		{s.workflow}
																		{s.scope === "branch" ? ` · ${s.branch ?? "未知引用"}` : ""}
																	</div>
																</div>
															</div>
														</TableCell>
														<TableCell>
															<CandyBadge tone={VERDICT[s.verdict].tone}>
																{VERDICT[s.verdict].label}
															</CandyBadge>
															{s.scope === "branch" ? (
																<CandyBadge tone="gray">分支观察</CandyBadge>
															) : null}
															<div className="mt-1 text-xs text-basalt-muted-foreground">
																{s.reason}
															</div>
														</TableCell>
														<TableCell>
															<RunStrip s={s} />
														</TableCell>
														<TableCell className={NUM_CELL}>
															{s.rate === null ? "—" : `${Math.round(s.rate * 100)}%`}
														</TableCell>
														<TableCell className={DATE_CELL}>
															<div className="flex flex-col items-end gap-0.5">
																<span className="inline-flex items-center justify-end gap-1.5">
																	<Clock3
																		className="size-3.5 shrink-0"
																		strokeWidth={1.5}
																		aria-hidden="true"
																	/>
																	<time
																		dateTime={s.lastRun ?? undefined}
																		title={s.lastRun ? formatDate(s.lastRun) : undefined}
																	>
																		{ago(s.lastRun, data.now)}
																	</time>
																</span>
																{s.lastSuccess && s.lastSuccess !== s.lastRun ? (
																	<span
																		className="text-xs text-basalt-muted-foreground"
																		title={formatDate(s.lastSuccess)}
																	>
																		成功 {ago(s.lastSuccess, data.now)}
																	</span>
																) : null}
															</div>
														</TableCell>
													</TableRow>
												))}
											</TableBody>
										</Table>
									</TableScroll>
									{streams.length ? null : (
										<EmptyState
											icon={<Workflow />}
											title="没有符合筛选的工作流"
											description="调整筛选条件或清除搜索，查看当前保存的工作流。"
											action={
												<Button
													variant="secondary"
													size="sm"
													onClick={() => setFilters({ verdict: "", repo: "", query: "" })}
												>
													清除筛选
												</Button>
											}
										/>
									)}
								</LayerCard.Body>
							</LayerCard>
						</SectionRule>

						<SectionRule
							title={
								<IconLabel
									icon={Tag}
									hint="按发布流水线状态和距最近版本的时间排序。超过 3 个典型间隔（或 90 天）未发布标记为久未发布。"
									hintLabel="发布说明"
								>
									发布
								</IconLabel>
							}
						>
							<LayerCard>
								<LayerCard.Body className="p-0">
									<TableScroll label="发布列表">
										<Table className="giraffe-data-table min-w-[720px]" data-testid="release-list">
											<TableHeader>
												<TableRow>
													<TableHead data-grow>仓库</TableHead>
													<TableHead>最新版本</TableHead>
													<TableHead>发布流水线</TableHead>
													<TableHead className={NUM_HEAD}>距今</TableHead>
													<TableHead className={NUM_HEAD}>间隔中位</TableHead>
													<TableHead className={NUM_HEAD}>30 天发布</TableHead>
												</TableRow>
											</TableHeader>
											<TableBody>
												{releases.map((r) => (
													<TableRow key={r.repo}>
														<TableCell>
															<ProjectLink
																repo={r.repo}
																className="font-medium text-basalt-foreground"
															/>
														</TableCell>
														<TableCell>
															<span className="inline-flex items-center gap-1.5">
																<Tag
																	className="size-3.5 shrink-0 text-basalt-muted-foreground"
																	strokeWidth={1.5}
																	aria-hidden="true"
																/>
																{r.latest ?? (
																	<span className="text-basalt-muted-foreground">从未发布</span>
																)}
															</span>
														</TableCell>
														<TableCell>
															{r.pipeline === "none" ? (
																<span className="text-basalt-muted-foreground">无发布工作流</span>
															) : (
																<CandyBadge tone={VERDICT[r.pipeline].tone}>
																	{VERDICT[r.pipeline].label}
																	{r.pipelineStreak > 1 ? ` · ${r.pipelineStreak} 次` : ""}
																</CandyBadge>
															)}
														</TableCell>
														<TableCell className={NUM_CELL}>
															{r.ageDays === null ? "—" : `${r.ageDays} 天`}
															{r.stale ? <span className="giraffe-ci-stale">久未发布</span> : null}
														</TableCell>
														<TableCell className={NUM_CELL}>
															{r.cadenceDays === null ? "—" : `${r.cadenceDays} 天`}
														</TableCell>
														<TableCell className={NUM_CELL}>{formatCount(r.recent30)}</TableCell>
													</TableRow>
												))}
											</TableBody>
										</Table>
									</TableScroll>
								</LayerCard.Body>
							</LayerCard>
						</SectionRule>
					</>
				);
			}}
		</SnapshotPage>
	);
}

function ago(at: string | null, now: string): string {
	const d = daysAgo(at, now);
	return d === null ? "—" : d === 0 ? "今天" : `${d} 天前`;
}

function Tile({
	icon: Icon,
	tone,
	label,
	value,
	note,
}: {
	icon: typeof Workflow;
	tone: keyof typeof VERDICT;
	label: string;
	value: number;
	note: string;
}) {
	return (
		<div data-tone={tone}>
			<dt>
				<Icon className="size-4" aria-hidden="true" />
				{label}
			</dt>
			<dd>
				<strong>{formatCount(value)}</strong>
				<small>{note}</small>
			</dd>
		</div>
	);
}

function RunStrip({ s, axis = false }: { s: CiStream; axis?: boolean }) {
	const cells = runTimeline(s.recent);
	return (
		<span className="giraffe-run-strip" data-axis={axis || undefined}>
			<span className="giraffe-run-cells" role="img" aria-label={runSummary(cells)}>
				{RUN_SLOTS.slice(cells.length).map((slot) => (
					<i key={`empty-${slot}`} data-empty aria-hidden="true" />
				))}
				{cells.map((c) => (
					<i
						key={c.id}
						data-latest={c.latest || undefined}
						style={{ color: OUTCOME_COLOR[c.outcome] }}
						title={c.label}
					/>
				))}
			</span>
			{axis && cells.length ? (
				<span className="giraffe-run-axis" aria-hidden="true">
					<span>旧</span>
					<span>最新</span>
				</span>
			) : null}
		</span>
	);
}

function StreamCard({ s, now }: { s: CiStream; now: string }) {
	return (
		<li>
			<LayerCard padding="md" className="giraffe-ci-card">
				<div className="flex items-start justify-between gap-3">
					<div className="min-w-0">
						<ProjectLink repo={s.repo} className="font-semibold text-basalt-foreground" />
						<p className="text-xs text-basalt-muted-foreground">
							{s.workflow} · {s.branch}
						</p>
					</div>
					<CandyBadge tone="red">
						{s.brokenBy === "streak" ? `连续 ${s.streak} 次` : `${s.failures}/${s.decided} 失败`}
					</CandyBadge>
				</div>
				<RunStrip s={s} axis />
				<p className="giraffe-stat-inline">
					{s.brokenBy === "streak" ? (
						<span>
							失败始于 <strong>{ago(s.failingSince, now)}</strong>
						</span>
					) : (
						<span>
							成功率 <strong>{s.rate === null ? "—" : `${Math.round(s.rate * 100)}%`}</strong>
						</span>
					)}
					<span>
						最后成功 <strong>{ago(s.lastSuccess, now)}</strong>
					</span>
				</p>
				<Link
					href={`https://github.com/${s.repo}/actions?query=${encodeURIComponent(`workflow:"${s.workflow}"`)}`}
					target="_blank"
					rel="noreferrer"
					className="inline-flex items-center gap-1 text-xs"
				>
					在 GitHub 查看运行 <ArrowUpRight className="size-3" aria-hidden="true" />
				</Link>
			</LayerCard>
		</li>
	);
}

function WatchList({
	items,
	now,
	muted = false,
}: {
	items: CiStream[];
	now: string;
	muted?: boolean;
}) {
	return (
		<div className="giraffe-watch" data-muted={muted || undefined}>
			{items.length ? (
				<ul>
					{items.slice(0, 12).map((s) => (
						<li key={`${s.repo}:${s.workflow}:${s.scope}:${s.branch}`}>
							<div className="giraffe-watch-name">
								<ProjectLink repo={s.repo} />
								<small>{s.workflow}</small>
							</div>
							<RunStrip s={s} />
							<span className="giraffe-watch-meta">
								{s.failures}/{s.decided} · {ago(s.lastRun, now)}
							</span>
						</li>
					))}
				</ul>
			) : (
				<p className="text-xs text-basalt-muted-foreground">无</p>
			)}
			{items.length > 12 ? (
				<p className="text-xs text-basalt-muted-foreground">
					另有 {items.length - 12} 条，见下方全部工作流。
				</p>
			) : null}
		</div>
	);
}
