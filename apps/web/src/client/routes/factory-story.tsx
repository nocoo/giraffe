import { Button, SegmentControl } from "@nocoo/basalt";
import {
	ANIMATION_PROPS,
	BAR_RADIUS,
	ChartTooltip,
	ChartTooltipRow,
	cartesianAxisProps,
	chartTooltipProps,
	GRID_PROPS,
} from "@nocoo/basalt/components/chart";
import {
	Table,
	TableBody,
	TableCaption,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@nocoo/basalt/components/table";
import { ArrowDownRight, ArrowRight, ArrowUpRight } from "@nocoo/basalt/icons";
import type { ReactNode } from "react";
import {
	CartesianGrid,
	Cell,
	ReferenceArea,
	ReferenceLine,
	Scatter,
	ScatterChart,
	Tooltip,
	XAxis,
	YAxis,
	ZAxis,
} from "recharts";
import { ChartFrame, chartAxisLabel, TimeSeriesChart } from "../components/layout/charts";
import { LanguageLabel } from "../components/layout/table-chrome";
import { categoryColor, FLOW_COLORS } from "../lib/chart-theme";
import { formatDayRange } from "../lib/format";
import {
	activityAge,
	activityQuadrant,
	backlogRows,
	type factoryBoard,
	formatRate,
	formatFactoryCount as n,
	type Period,
	type PeriodSummary,
	periodChange,
	type RepoActivity,
} from "../viewmodels/factory";
import { FactoryPanel } from "./factory-charts";

type Board = ReturnType<typeof factoryBoard>;
type Day = Board["days"][number];
const PERIOD_OPTIONS = [
	{ value: "1", label: "1 天" },
	{ value: "7", label: "7 天" },
	{ value: "30", label: "30 天" },
];

function Change({
	current,
	previous,
	known,
	kind = "count",
	invert = false,
}: {
	current: number | null;
	previous: number | null;
	known: boolean;
	kind?: "count" | "rate" | "delta";
	invert?: boolean;
}) {
	if (!known) return <span className="factory-change">基线不完整</span>;
	const change = periodChange(current, previous, kind);
	const Icon =
		change.direction === "up"
			? ArrowUpRight
			: change.direction === "down"
				? ArrowDownRight
				: ArrowRight;
	const good = change.direction === "flat" ? undefined : (change.direction === "up") !== invert;
	return (
		<span
			className="factory-change"
			data-tone={good === undefined ? "flat" : good ? "good" : "bad"}
		>
			<Icon className="size-3" aria-hidden="true" />
			{change.label}
		</span>
	);
}

function stockMove(label: string, stock: { from: number | null; to: number | null }, now: number) {
	if (stock.from === null || stock.to === null) return `当前 ${label} ${n(now)}`;
	const delta = stock.to - stock.from;
	return `${label} ${n(stock.from)} → ${n(stock.to)}（${delta > 0 ? "+" : ""}${n(delta)}）`;
}

/** Flow over the chosen period against the preceding equal period, plus the current stock. */
export function PeriodStrip({
	periods,
	period,
	onPeriod,
	totals,
	activeRepos,
}: {
	periods: PeriodSummary[];
	period: Period;
	onPeriod: (value: Period) => void;
	totals: Board["totals"];
	activeRepos: number;
}) {
	const p = periods.find((x) => x.days === period) ?? periods[0];
	if (!p) return null;
	const c = p.current;
	const v = p.previous;
	const rate = (x: { ciSuccess: number; ciFailure: number }) =>
		x.ciSuccess + x.ciFailure ? x.ciSuccess / (x.ciSuccess + x.ciFailure) : null;
	const cells: {
		label: string;
		value: string;
		sub: ReactNode;
		change: ReactNode;
	}[] = [
		{
			label: "提交",
			value: n(c.commits),
			sub: `${c.active}/${totals.repos} 仓有提交`,
			change: (
				<Change
					current={c.commits}
					previous={v.commits}
					known={p.complete.commits && p.previousComplete.commits}
				/>
			),
		},
		{
			label: "PR 合并 / 新开",
			value: `${n(c.prMerged)} / ${n(c.prOpened)}`,
			sub: stockMove("open", p.stock.openPrs, totals.openPrs),
			change: (
				<Change
					current={c.prMerged}
					previous={v.prMerged}
					known={p.complete.prs && p.previousComplete.prs}
				/>
			),
		},
		{
			label: "Issue 关闭 / 新开 · 净增变化",
			value: `${n(c.issueClosed)} / ${n(c.issueOpened)}`,
			sub: stockMove("open", p.stock.openIssues, totals.openIssues),
			change: (
				<Change
					current={c.issueOpened - c.issueClosed}
					previous={v.issueOpened - v.issueClosed}
					known={p.complete.issues && p.previousComplete.issues}
					kind="delta"
					invert
				/>
			),
		},
		{
			label: "CI 成功率",
			value: formatRate(rate(c)),
			sub: `${n(c.ciSuccess + c.ciFailure)} 次判定运行`,
			change: (
				<Change
					current={rate(c)}
					previous={rate(v)}
					known={p.complete.actions && p.previousComplete.actions}
					kind="rate"
				/>
			),
		},
		{
			label: "发布",
			value: n(c.releases),
			sub: `前 ${period} 天 ${n(v.releases)}`,
			change: (
				<Change
					current={c.releases}
					previous={v.releases}
					known={p.complete.releases && p.previousComplete.releases}
				/>
			),
		},
	];
	return (
		<section className="factory-period" aria-label="区间变化">
			<header>
				<SegmentControl
					aria-label="统计区间"
					className="max-w-full"
					value={String(period)}
					options={PERIOD_OPTIONS}
					onValueChange={(value) => onPeriod(Number(value) as Period)}
				/>
				<span>
					{formatDayRange(p.since, p.until, p.timezone)} · 对比前 {period} 天 · {activeRepos} 仓 7
					日内活跃
				</span>
			</header>
			<dl>
				{cells.map((cell) => (
					<div key={cell.label}>
						<dt>{cell.label}</dt>
						<dd>
							<strong>{cell.value}</strong>
							{cell.change}
						</dd>
						<dd className="factory-period-sub">{cell.sub}</dd>
					</div>
				))}
			</dl>
		</section>
	);
}

function known(d: Day, key: keyof Day, stream: keyof Day["complete"]): number | null {
	const value = d[key] as number | null;
	if (value === null) return null;
	return d.complete[stream] || value ? value : null;
}

function shown(value: number | null, complete: boolean): string {
	if (value === null) return "未知";
	return complete ? n(value) : value ? `≥ ${n(value)}` : "未知";
}

/** Keep sparse or all-null line series on a readable count scale. */
export function factoryCountAxisDomain(
	values: readonly (number | null | undefined)[],
): [number, number] {
	const observed = values.filter((value): value is number => value != null);
	return [0, Math.max(1, observed.length ? Math.max(...observed) : 0)];
}

export function factoryCountAxisTicks(domain: readonly [number, number]): number[] {
	const [min, max] = domain;
	if (max <= min) return [min, min + 1];
	if (max - min <= 4) return [min, max];
	return [min, Math.round((min + max) / 2), max];
}

const FACTORY_RATE_AXIS_TICKS = [0, 0.25, 0.5, 0.75, 1] as const;

/** Output (bars, left axis) against how widely the work was spread (line, right axis). */
export function CommitBreadthChart({ days }: { days: Day[] }) {
	const data = days.map((d) => ({ ...d, commitsKnown: known(d, "commits", "commits") }));
	const breadthDomain = factoryCountAxisDomain(data.map((d) => d.activeRepos7));
	return (
		<TimeSeriesChart
			data={data}
			xKey="date"
			ariaLabel="提交产出与覆盖面"
			size="factory-plot factory-plot-tall w-full"
			legend={{
				shape: "line",
				items: [
					{ key: "commitsKnown", label: "每日提交", color: FLOW_COLORS.commits },
					{ key: "activeRepos7", label: "7 日活跃仓库数 · 右轴", color: FLOW_COLORS.release },
				],
			}}
			summary={
				<span className="sr-only">
					柱为每日提交数（左轴），折线为截至当日 7
					天内有提交的仓库数（右轴）；完整逐日数值见每日账本。
				</span>
			}
			leftAxis={{ label: "提交" }}
			rightAxis={{
				domain: breadthDomain,
				ticks: factoryCountAxisTicks(breadthDomain),
				allowDecimals: false,
				allowDataOverflow: true,
				secondaryStyle: true,
			}}
			tooltipTitle={(d) => formatDayRange(d.date, d.date, d.timezone)}
			tooltipRows={[
				{
					label: "提交",
					color: FLOW_COLORS.commits,
					value: (d) => shown(d.commits, d.complete.commits),
				},
				{
					label: "7 日活跃仓库",
					color: FLOW_COLORS.release,
					value: (d) => (d.activeRepos7 === null ? "—" : n(d.activeRepos7)),
				},
			]}
			bars={[
				{
					key: "commitsKnown",
					name: "提交",
					color: FLOW_COLORS.commits,
					fillOpacity: 0.85,
					radius: BAR_RADIUS.vertical,
				},
			]}
			lines={[
				{
					key: "activeRepos7",
					name: "7 日活跃仓库",
					color: FLOW_COLORS.release,
					type: "monotone",
				},
			]}
		/>
	);
}

/**
 * Daily inflow/outflow as diverging bars on the left axis, the resulting open stock as a line on the right.
 * The line is omitted where incomplete events would make the backwards reconstruction wrong.
 */
export function FlowStockChart({ days, kind }: { days: Day[]; kind: "prs" | "issues" }) {
	const prs = kind === "prs";
	const data = days.map((d) => {
		const opened = known(d, prs ? "prOpened" : "issueOpened", kind);
		const closed = prs ? known(d, "prMerged", "prs") : known(d, "issueClosed", "issues");
		return {
			...d,
			opened,
			closed: closed === null ? null : -closed,
			rejected: prs ? (known(d, "prClosed", "prs") === null ? null : -(d.prClosed ?? 0)) : null,
			stock: prs ? d.openPrs : d.openIssues,
		};
	});
	const title = prs ? "PR" : "Issue";
	const stockDomain = factoryCountAxisDomain(data.map((d) => d.stock));
	return (
		<TimeSeriesChart
			data={data}
			xKey="date"
			ariaLabel={`${title} 流量与存量`}
			size="factory-plot w-full"
			stackOffset="sign"
			zeroLine
			legend={{
				shape: "bar",
				items: [
					{ key: "opened", label: `新开 ${title} ↑`, color: FLOW_COLORS.opened },
					{ key: "closed", label: prs ? "合并 ↓" : "关闭 ↓", color: FLOW_COLORS.closed },
					...(prs ? [{ key: "rejected", label: "未合并关闭 ↓", color: FLOW_COLORS.muted }] : []),
					{ key: "stock", label: "Open 存量 · 右轴", color: FLOW_COLORS.stock },
				],
			}}
			summary={
				<span className="sr-only">
					每日新开向上、完成向下（左轴）；折线为当日结束时 open 的 {title}{" "}
					数（右轴），由当前数量按事件倒推。
				</span>
			}
			leftAxis={{ label: "每日流量", tickFormatter: (v) => n(Math.abs(v)) }}
			rightAxis={{
				domain: stockDomain,
				ticks: factoryCountAxisTicks(stockDomain),
				allowDecimals: false,
				allowDataOverflow: true,
				secondaryStyle: true,
			}}
			tooltipTitle={(d) => formatDayRange(d.date, d.date, d.timezone)}
			tooltipRows={[
				{
					label: "新开",
					color: FLOW_COLORS.opened,
					value: (d) => shown(prs ? d.prOpened : d.issueOpened, d.complete[kind]),
				},
				{
					label: prs ? "合并" : "关闭",
					color: FLOW_COLORS.closed,
					value: (d) => shown(prs ? d.prMerged : d.issueClosed, d.complete[kind]),
				},
				...(prs
					? [
							{
								label: "未合并关闭 ↓",
								color: FLOW_COLORS.muted,
								value: (d: Day) => shown(d.prClosed, d.complete.prs),
							},
						]
					: []),
				{
					label: "日终 open",
					color: FLOW_COLORS.stock,
					value: (d) => {
						const v = prs ? d.openPrs : d.openIssues;
						return v === null ? "无法倒推" : n(v);
					},
				},
			]}
			bars={[
				{ key: "opened", stackId: "f", color: FLOW_COLORS.opened, radius: BAR_RADIUS.vertical },
				{ key: "closed", stackId: "f", color: FLOW_COLORS.closed },
				...(prs
					? [{ key: "rejected", stackId: "f", color: FLOW_COLORS.muted, fillOpacity: 0.65 }]
					: []),
			]}
			lines={[{ key: "stock", color: FLOW_COLORS.stock, type: "stepAfter" }]}
		/>
	);
}

/** Merged throughput (bars, left) with the rolling CI success rate (line, right). */
export function DeliveryChart({ days }: { days: Day[] }) {
	const data = days.map((d) => ({
		...d,
		merged: known(d, "prMerged", "prs"),
		rel: known(d, "releases", "releases"),
	}));
	return (
		<TimeSeriesChart
			data={data}
			xKey="date"
			ariaLabel="交付吞吐"
			size="factory-plot w-full"
			legend={{
				shape: "line",
				items: [
					{ key: "merged", label: "合并 PR", color: FLOW_COLORS.merged },
					{ key: "rel", label: "Release", color: FLOW_COLORS.opened },
					{ key: "ciRate7", label: "CI 7 日成功率 · 右轴", color: FLOW_COLORS.release },
				],
			}}
			summary={
				<span className="sr-only">
					柱为每日合并 PR 与 Release（左轴），折线为截至当日 7 天 CI
					成功率（右轴）；逐日数值见每日账本。
				</span>
			}
			leftAxis={{ label: "交付数" }}
			rightAxis={{
				domain: [0, 1],
				ticks: FACTORY_RATE_AXIS_TICKS,
				allowDataOverflow: true,
				secondaryStyle: true,
				tickFormatter: (v) => `${Math.round(v * 100)}%`,
			}}
			tooltipTitle={(d) => formatDayRange(d.date, d.date, d.timezone)}
			tooltipRows={[
				{
					label: "合并 PR",
					color: FLOW_COLORS.merged,
					value: (d) => shown(d.prMerged, d.complete.prs),
				},
				{
					label: "Release",
					color: FLOW_COLORS.opened,
					value: (d) => shown(d.releases, d.complete.releases),
				},
				{
					label: "CI 7 日成功率",
					color: FLOW_COLORS.release,
					value: (d) => formatRate(d.ciRate7),
				},
			]}
			bars={[
				{ key: "merged", stackId: "d", color: FLOW_COLORS.merged },
				{ key: "rel", stackId: "d", color: FLOW_COLORS.opened, radius: BAR_RADIUS.vertical },
			]}
			lines={[{ key: "ciRate7", color: FLOW_COLORS.release, type: "monotone" }]}
		/>
	);
}

/** Per-repository 1/7/30-day change matrix: heat cells for flow, bars for stock. */
export function RepoPeriodMatrix({
	activity,
	until,
	period,
	onSelect,
}: {
	activity: RepoActivity[];
	until: (repo: string) => string;
	period: Period;
	onSelect: (repo: string) => void;
}) {
	const rows = [...activity].sort(
		(a, b) =>
			b.periods[period].commits - a.periods[period].commits ||
			b.periods[30].commits - a.periods[30].commits ||
			a.name.localeCompare(b.name),
	);
	const max = Object.fromEntries(
		([1, 7, 30] as const).map((p) => [
			p,
			Math.max(1, ...activity.map((r) => r.periods[p].commits)),
		]),
	) as Record<Period, number>;
	const maxStock = Math.max(1, ...activity.map((r) => r.openIssues + r.openPrs));
	const heat = (value: number, p: Period) =>
		value ? Math.min(4, Math.ceil((value / max[p]) * 4)) : 0;
	return (
		<div className="factory-matrix-scroll" data-basalt-table-container="" data-edge="attached">
			<Table density="compact" className="factory-matrix">
				<TableCaption className="sr-only">
					各仓库最近 1、7、30 个完整统计日的提交、PR 与 Issue 变化，以及当前积压
				</TableCaption>
				<TableHeader>
					<TableRow>
						<TableHead scope="col">仓库</TableHead>
						<TableHead scope="colgroup" colSpan={3}>
							提交 · 1 / 7 / 30 天
						</TableHead>
						<TableHead scope="col">周环比</TableHead>
						<TableHead scope="col">PR 合并 / 新开</TableHead>
						<TableHead scope="col">Issue 关 / 开</TableHead>
						<TableHead scope="col">积压 Issue · PR</TableHead>
						<TableHead scope="col">最后提交</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{rows.map((r) => {
						const flow = r.periods[period];
						const stock = r.openIssues + r.openPrs;
						const aged = (r.agedIssues ?? 0) + (r.agedPrs ?? 0);
						return (
							<TableRow key={r.name}>
								<TableHead scope="row">
									<Button
										type="button"
										variant="ghost"
										className="factory-matrix-repo"
										onClick={() => onSelect(r.name)}
									>
										<strong>{r.name.split("/")[1]}</strong>
										<LanguageLabel name={r.language} />
									</Button>
								</TableHead>
								{([1, 7, 30] as const).map((p) => (
									<TableCell
										key={p}
										className="factory-heat"
										data-level={r.known.commits ? heat(r.periods[p].commits, p) : "unknown"}
										data-focus={p === period || undefined}
										title={`${p} 天 ${r.known.commits ? n(r.periods[p].commits) : "未采集"} 次提交`}
									>
										{r.known.commits ? n(r.periods[p].commits) : "—"}
									</TableCell>
								))}
								<TableCell>
									{r.known.commits ? (
										<Change current={r.periods[7].commits} previous={r.previous7} known />
									) : (
										"—"
									)}
								</TableCell>
								<TableCell className="factory-matrix-num">
									{r.known.prs ? `${n(flow.prMerged)} / ${n(flow.prOpened)}` : "—"}
								</TableCell>
								<TableCell className="factory-matrix-num">
									{r.known.issues ? (
										<span data-net={flow.issueOpened > flow.issueClosed ? "up" : undefined}>
											{n(flow.issueClosed)} / {n(flow.issueOpened)}
										</span>
									) : (
										"—"
									)}
								</TableCell>
								<TableCell>
									<div
										className="factory-stock"
										title={`Open issue ${r.openIssues} · Open PR ${r.openPrs} · 长龄 ${aged}`}
									>
										<span className="factory-stock-track" aria-hidden="true">
											<span
												data-kind="issue"
												style={{ width: `${(r.openIssues / maxStock) * 100}%` }}
											/>
											<span data-kind="pr" style={{ width: `${(r.openPrs / maxStock) * 100}%` }} />
										</span>
										<span className="factory-matrix-num">
											{stock ? `${n(r.openIssues)} · ${n(r.openPrs)}` : "0"}
											{aged ? <em>{aged} 长龄</em> : null}
										</span>
									</div>
								</TableCell>
								<TableCell
									className="factory-matrix-age"
									data-stale={
										!r.last || r.last < until(r.name).slice(0, 10).replace(/\d\d$/, "") || undefined
									}
								>
									{r.known.commits ? activityAge(r.last, until(r.name)) : "未采集"}
								</TableCell>
							</TableRow>
						);
					})}
				</TableBody>
			</Table>
		</div>
	);
}

/** Backlog stock per repository, with aged share and 30-day completions for context. */
export function BacklogPanel({
	activity,
	onSelect,
}: {
	activity: RepoActivity[];
	onSelect: (repo: string, stream: "issues" | "prs") => void;
}) {
	const backlog = backlogRows(activity);
	return (
		<FactoryPanel title="积压任务" hint="长龄：Issue ≥14 天、PR ≥7 天。">
			<div className="factory-backlog-head">
				<div>
					<strong>{n(backlog.openIssues + backlog.openPrs)}</strong>
					<span>
						项 open · {n(backlog.openIssues)} Issue · {n(backlog.openPrs)} PR
					</span>
				</div>
				<div>
					<strong>{n(backlog.aged)}</strong>
					<span>长龄</span>
				</div>
				<div>
					<strong>{n(backlog.clear)}</strong>
					<span>仓库已清空</span>
				</div>
			</div>
			{backlog.rows.length ? (
				<ol className="factory-backlog">
					{backlog.rows.slice(0, 12).map((r) => (
						<li key={r.name}>
							<Button
								type="button"
								variant="ghost"
								className="factory-backlog-row"
								onClick={() => onSelect(r.name, r.openIssues >= r.openPrs ? "issues" : "prs")}
							>
								<span className="factory-backlog-name">{r.name.split("/")[1]}</span>
								<span className="factory-backlog-bar" aria-hidden="true">
									<span
										data-kind="issue"
										style={{ flexBasis: `${(r.openIssues / backlog.max) * 100}%` }}
									>
										{r.agedIssues ? (
											<i
												style={{ width: `${(r.agedIssues / Math.max(1, r.openIssues)) * 100}%` }}
											/>
										) : null}
									</span>
									<span data-kind="pr" style={{ flexBasis: `${(r.openPrs / backlog.max) * 100}%` }}>
										{r.agedPrs ? (
											<i style={{ width: `${(r.agedPrs / Math.max(1, r.openPrs)) * 100}%` }} />
										) : null}
									</span>
								</span>
								<span className="factory-backlog-total">{n(r.total)}</span>
								<span className="factory-backlog-done" title="最近 30 天关闭 Issue + 合并 PR">
									30 天完成 {n(r.done30)}
								</span>
							</Button>
						</li>
					))}
				</ol>
			) : (
				<p className="factory-chart-empty min-h-24">当前没有 open 的 Issue 或 PR。</p>
			)}
			<p className="factory-backlog-legend">
				<span data-kind="issue">Issue</span>
				<span data-kind="pr">PR</span>
				<span data-kind="aged">长龄</span>
				{backlog.rows.length > 12 ? <span>另有 {backlog.rows.length - 12} 个仓库</span> : null}
			</p>
		</FactoryPanel>
	);
}

const LOG_TICKS = [1, 2, 6, 11, 51, 101, 501, 1001, 5001];
/** Activity versus backlog; the upper-left quadrant is where work accumulates without progress. */
export function ActivityQuadrant({
	activity,
	onSelect,
}: {
	activity: RepoActivity[];
	onSelect: (repo: string) => void;
}) {
	const q = activityQuadrant(activity);
	if (!q.points.length) return <p className="factory-chart-empty">尚无提交观测。</p>;
	// Commits are heavily skewed across repositories; a log axis (offset by one for zero) keeps the tail readable.
	const points = q.points.map((p, i) => ({
		...p,
		x: p.commits + 1,
		y: p.backlog + ((i % 5) - 2) * 0.06,
	}));
	const xMax = Math.max(10, ...points.map((p) => p.x)) * 1.15;
	const yMax = Math.max(1, ...q.points.map((p) => p.backlog)) + 0.5;
	return (
		<>
			<ChartFrame
				size="factory-plot w-full"
				ariaLabel="仓库提交与开放工作"
				summary={
					<span className="sr-only">
						横轴为最近 30 天提交，纵轴为当前 open Issue 与
						PR；虚线为中位数，左上象限表示积压高而推进少。
					</span>
				}
			>
				<ScatterChart margin={{ top: 12, right: 12, left: 16, bottom: 4 }}>
					<CartesianGrid {...GRID_PROPS} />
					<ReferenceArea
						x1={1}
						x2={q.medianCommits + 1}
						y1={q.medianBacklog}
						y2={yMax}
						fill="var(--color-giraffe-yellow)"
						fillOpacity={0.07}
						ifOverflow="extendDomain"
					/>
					<XAxis
						type="number"
						dataKey="x"
						name="30 天提交"
						scale="log"
						domain={[1, xMax]}
						ticks={LOG_TICKS.filter((t) => t <= xMax)}
						tickFormatter={(v: number) => n(v - 1)}
						{...cartesianAxisProps()}
						label={{
							value: "30 天提交 →",
							position: "insideBottomRight",
							offset: -2,
							style: { fontSize: 12, fill: "var(--color-basalt-muted-foreground)" },
						}}
					/>
					<YAxis
						type="number"
						dataKey="y"
						name="Open"
						domain={[-0.5, yMax]}
						allowDecimals={false}
						width={32}
						{...cartesianAxisProps()}
						label={chartAxisLabel("积压 ↑", "left")}
						tickFormatter={(v: number) => (Number.isInteger(v) && v >= 0 ? n(v) : "")}
						allowDataOverflow
					/>
					<ZAxis range={[48, 48]} />
					<ReferenceLine
						x={q.medianCommits}
						stroke="var(--color-basalt-chart-axis)"
						strokeOpacity={0.45}
						strokeDasharray="4 4"
					/>
					<ReferenceLine
						y={q.medianBacklog}
						stroke="var(--color-basalt-chart-axis)"
						strokeOpacity={0.45}
						strokeDasharray="4 4"
					/>
					<Tooltip
						{...chartTooltipProps()}
						content={({ active, payload }) => {
							const p = payload?.[0]?.payload as (typeof q.points)[number] | undefined;
							if (!active || !p) return null;
							return (
								<ChartTooltip className="flex min-w-44 flex-col gap-1 text-basalt-sm">
									<strong className="mb-1 font-semibold">{p.name}</strong>
									<ChartTooltipRow
										label="30 天提交"
										value={n(p.commits)}
										color={categoryColor(p.language)}
									/>
									<ChartTooltipRow label="Open 积压" value={n(p.backlog)} hideIndicator />
								</ChartTooltip>
							);
						}}
					/>
					<Scatter
						name="仓库"
						data={points}
						{...ANIMATION_PROPS}
						onClick={(point) => {
							const name = (point.payload as { name?: unknown } | undefined)?.name;
							if (typeof name === "string") onSelect(name);
						}}
					>
						{q.points.map((p) => (
							<Cell
								key={p.name}
								fill={categoryColor(p.language)}
								stroke="var(--color-basalt-card)"
								strokeWidth={2}
							/>
						))}
					</Scatter>
				</ScatterChart>
			</ChartFrame>
			{q.stalled.length ? (
				<p className="factory-quadrant-note">
					<span>积压高、推进少：</span>
					{q.stalled.slice(0, 5).map((p) => (
						<Button
							key={p.name}
							type="button"
							variant="ghost"
							className="factory-link"
							onClick={() => onSelect(p.name)}
						>
							{p.name.split("/")[1]}
						</Button>
					))}
				</p>
			) : null}
		</>
	);
}
