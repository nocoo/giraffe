import { Button, SegmentControl } from "@nocoo/basalt";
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
import { GitPullRequest } from "@nocoo/basalt/icons";
import { type CSSProperties, useMemo, useState } from "react";
import { CandyBadge } from "../components/layout/candy-badge";
import { ChartBrick } from "../components/layout/chart-brick";
import {
	INLINE_SEGMENT,
	ResultCount,
	SearchField,
	TableScroll,
} from "../components/layout/collection-chrome";
import { DataTimeSource } from "../components/layout/data-time";
import { EmptyState } from "../components/layout/empty-state";
import { IconLabel } from "../components/layout/icon-label";
import {
	ActiveFilters,
	AgeStrip,
	Breakdown,
	OverviewCard,
} from "../components/layout/overview-cards";
import { ListPageSkeleton } from "../components/layout/page-skeleton";
import { ProjectLink } from "../components/layout/project-identity";
import { ShareBar } from "../components/layout/rank-bars";
import { RepositoryScopeFilter } from "../components/layout/repository-scope";
import {
	SnapshotPage,
	useFactoryTrend,
	useFilterPicks,
	useSnapshotState,
} from "../components/layout/snapshot-page";
import {
	PersonCell,
	PrChurnCell,
	PrStatusCell,
	RecordTitleCell,
	RelativeTime,
	SortButton,
} from "../components/layout/table-chrome";
import { chartColor } from "../lib/chart-theme";
import { DATE_CELL, formatCount, NUM_HEAD } from "../lib/format";
import { PAGE_DESCRIPTIONS } from "../lib/navigation";
import {
	mergedHistory,
	PR_SIZES,
	pullsBoard,
	REVIEW_STATES,
	type WorkFilters,
} from "../viewmodels/boards";
import { AGE_BUCKETS, shortRepo } from "../viewmodels/overview";
import { loadPulls, type PullSort, visiblePulls } from "../viewmodels/work-items";
import { FlowStockChart } from "./factory-story";

type PullFilters = WorkFilters & { review: string };
const NO_FILTERS: PullFilters = { repo: "", label: "", author: "", age: "", review: "" };
const FILTER_LABELS = { repo: "仓库", author: "作者", age: "年龄", review: "审查" };
const REVIEW_COLORS = {
	draft: chartColor(0),
	required: chartColor(3),
	changes: chartColor(1),
	approved: "var(--color-basalt-chart-5)",
	none: "var(--color-basalt-border)",
};

export function PullsPage() {
	const [query, setQuery] = useState("");
	const [sort, setSort] = useState<PullSort>("updated");
	const { picked, pick, clear } = useFilterPicks<PullFilters>(NO_FILTERS);
	const [groupBy, setGroupBy] = useState<"repo" | "author">("repo");
	const { factory, days, freshness } = useFactoryTrend();
	const [snap] = useSnapshotState(loadPulls);
	const history = useMemo(
		() => (factory ? mergedHistory(factory.repos, factory.window.until, 30) : null),
		[factory],
	);

	const board = useMemo(
		() =>
			snap && !("missing" in snap) ? pullsBoard(snap.pull_requests, snap.fetched_at, picked) : null,
		[snap, picked],
	);
	const rows = useMemo(
		() => (board ? visiblePulls(board.rows, query, sort) : []),
		[board, query, sort],
	);

	return (
		<SnapshotPage
			title="Pull Requests"
			description={PAGE_DESCRIPTIONS["/pulls"]}
			state={snap}
			skeleton={
				<ListPageSkeleton
					label="加载 Pull Requests"
					cards={["bars", "columns", "rank", "rank"]}
					columns={5}
				/>
			}
			filters={
				<FilterBar label="Pull Requests 筛选" className="w-full">
					<SearchField
						value={query}
						onValueChange={setQuery}
						label="搜索 Pull Requests"
						placeholder="搜索仓库或标题"
					/>
					<SegmentControl
						legend="排序"
						className={INLINE_SEGMENT}
						value={sort}
						onValueChange={(value) => setSort(value as PullSort)}
						options={[
							{ value: "updated", label: "最近更新" },
							{ value: "repo", label: "按仓库" },
						]}
					/>
				</FilterBar>
			}
			actions={(data) => (
				<>
					<DataTimeSource
						entries={[{ label: "Pull Requests", at: data.fetched_at, freshness: data.freshness }]}
					/>
					<RepositoryScopeFilter />
					{data.truncated ? <CandyBadge tone="amber">已截断</CandyBadge> : null}
				</>
			)}
			scopeCount={(data) => data.freshness?.total ?? data.pull_requests.length}
		>
			{(data) => {
				if (!board) return null;
				return (
					<>
						{days.length ? (
							<ChartBrick
								title="PR 流量与存量"
								description="日终 open 存量由当前值按每日事件倒推。"
							>
								<DataTimeSource entries={[{ label: "活动统计", freshness }]} />
								<FlowStockChart days={days} kind="prs" />
								{history ? (
									<p className="giraffe-stat-inline mt-2">
										<span>
											30 天合并 <strong>{formatCount(history.merged)}</strong>
										</span>
										<span>
											新开 <strong>{formatCount(history.opened)}</strong>
										</span>
										<span>
											未合并关闭 <strong>{formatCount(history.closed)}</strong>
										</span>
										<span>
											创建到合并中位数{" "}
											<strong>
												{history.cycleHours === null
													? "—"
													: history.cycleHours < 1
														? `${Math.round(history.cycleHours * 60)} 分钟`
														: `${history.cycleHours.toFixed(1)} 小时`}
											</strong>
										</span>
									</p>
								) : null}
							</ChartBrick>
						) : null}
						<div className="giraffe-stat-inline" data-testid="pr-summary">
							<span>
								<strong>{formatCount(board.rows.length)}</strong>个 open PR ·{" "}
								{formatCount(board.repoCount)} 个仓库
							</span>
							<span>
								年龄中位数{" "}
								<strong>{board.medianAge === null ? "—" : `${board.medianAge} 天`}</strong>
							</span>
							<span>
								变更 <strong>+{formatCount(board.churn.additions)}</strong>/
								<strong>−{formatCount(board.churn.deletions)}</strong>行
							</span>
							<span>
								<strong>{formatCount(board.stale)}</strong>个超过 30 天
							</span>
						</div>
						{board.total ? (
							<>
								<div
									className="giraffe-overview"
									style={{ "--cols": history ? 4 : 3 } as CSSProperties}
								>
									<OverviewCard title="审查状态">
										<ShareBar
											label="PR 审查状态"
											legend={false}
											parts={REVIEW_STATES.map((r) => ({
												key: r.key,
												label: r.label,
												value: board.review.find((x) => x.key === r.key)?.value ?? 0,
												color: REVIEW_COLORS[r.key],
											}))}
										/>
										<div className="mt-4">
											<Breakdown
												rows={board.review.map((r) => ({
													name: r.key,
													value: r.value,
													color: REVIEW_COLORS[r.key],
												}))}
												max={Math.max(1, ...board.review.map((r) => r.value))}
												label="PR 按审查状态"
												active={picked.review}
												onSelect={pick("review")}
												format={(k) => REVIEW_STATES.find((r) => r.key === k)?.label ?? k}
											/>
										</div>
									</OverviewCard>
									<OverviewCard title="年龄与规模">
										<div className="flex flex-1 flex-col justify-between gap-4">
											<AgeStrip
												age={board.age}
												active={picked.age}
												onSelect={pick("age")}
												label="PR 年龄分布"
											/>
											<ShareBar
												label="PR 变更规模"
												parts={board.sizes.map((b, i) => ({
													key: b.key,
													label: PR_SIZES[i]?.label ?? b.key,
													value: b.value,
													color: `color-mix(in srgb,var(--color-basalt-chart-5) ${100 - i * 22}%,var(--color-basalt-border))`,
												}))}
											/>
										</div>
									</OverviewCard>
									{history ? (
										<OverviewCard title="合并最多的仓库" hint="近 30 天合并数。">
											<Breakdown
												rows={history.repos.rows}
												max={history.repos.max}
												label="近 30 天合并 PR 按仓库"
												active=""
												format={shortRepo}
											/>
										</OverviewCard>
									) : null}
									<OverviewCard title="按仓库与作者">
										<div className="mb-3 flex justify-end">
											<SegmentControl
												legend="分组维度"
												className={INLINE_SEGMENT}
												value={groupBy}
												onValueChange={(value) =>
													setGroupBy(value === "author" ? "author" : "repo")
												}
												options={[
													{ value: "repo", label: "仓库" },
													{ value: "author", label: "作者" },
												]}
											/>
										</div>
										{groupBy === "repo" ? (
											<Breakdown
												rows={board.repos.rows}
												max={board.repos.max}
												label="PR 按仓库"
												active={picked.repo}
												onSelect={pick("repo")}
												format={shortRepo}
											/>
										) : (
											<Breakdown
												rows={board.authors.rows}
												max={board.authors.max}
												label="PR 按作者"
												active={picked.author}
												onSelect={pick("author")}
												userAvatars
											/>
										)}
									</OverviewCard>
								</div>
								<ActiveFilters
									filters={picked}
									labels={FILTER_LABELS}
									format={{
										age: (k) => AGE_BUCKETS.find((b) => b.key === k)?.label ?? k,
										repo: shortRepo,
										review: (k) => REVIEW_STATES.find((r) => r.key === k)?.label ?? k,
									}}
									onClear={clear}
								/>
							</>
						) : null}
						<SectionRule
							title={<IconLabel icon={GitPullRequest}>Pull Requests</IconLabel>}
							actions={<ResultCount count={rows.length} total={data.pull_requests.length} />}
						>
							<LayerCard>
								<LayerCard.Body {...(rows.length === 0 ? {} : { className: "p-0" })}>
									{rows.length === 0 ? (
										<EmptyState
											icon={<GitPullRequest />}
											title={query.trim() ? "没有匹配结果" : "没有打开的 Pull Request"}
											description={
												query.trim()
													? "试试其他关键词，或清除搜索查看全部内容。"
													: "最近一次统一更新中没有相关内容。"
											}
											action={
												query.trim() ? (
													<Button variant="secondary" size="sm" onClick={() => setQuery("")}>
														清除搜索
													</Button>
												) : undefined
											}
										/>
									) : (
										<TableScroll label="Pull Request 列表">
											<Table className="giraffe-data-table min-w-[760px]" data-testid="pr-list">
												<TableHeader>
													<TableRow>
														<TableHead data-grow>
															<SortButton
																label="PR / 仓库"
																active={sort === "repo"}
																direction="asc"
																onClick={() => setSort("repo")}
															/>
														</TableHead>
														<TableHead>作者</TableHead>
														<TableHead>状态</TableHead>
														<TableHead className={NUM_HEAD}>变更</TableHead>
														<TableHead className={NUM_HEAD}>
															<SortButton
																label="更新"
																active={sort === "updated"}
																onClick={() => setSort("updated")}
															/>
														</TableHead>
													</TableRow>
												</TableHeader>
												<TableBody>
													{rows.map((row) => (
														<TableRow key={`${row.name_with_owner}#${row.number}`}>
															<TableCell className="w-[42%] min-w-64">
																<RecordTitleCell
																	icon={GitPullRequest}
																	href={row.url}
																	title={row.title}
																	meta={
																		<>
																			<span className="tabular-nums">#{row.number}</span>
																			<span aria-hidden="true">·</span>
																			<ProjectLink
																				repo={row.name_with_owner}
																				className="text-xs font-normal text-basalt-muted-foreground"
																			/>
																		</>
																	}
																/>
															</TableCell>
															<TableCell>
																<PersonCell login={row.author_login} />
															</TableCell>
															<TableCell>
																<PrStatusCell
																	draft={row.is_draft}
																	reviewDecision={row.review_decision}
																/>
															</TableCell>
															<TableCell>
																<PrChurnCell
																	additions={row.additions}
																	deletions={row.deletions}
																	label={`${row.name_with_owner}#${row.number} diff`}
																/>
															</TableCell>
															<TableCell className={DATE_CELL}>
																<RelativeTime value={row.updated_at} withIcon />
															</TableCell>
														</TableRow>
													))}
												</TableBody>
											</Table>
										</TableScroll>
									)}
								</LayerCard.Body>
							</LayerCard>
						</SectionRule>
					</>
				);
			}}
		</SnapshotPage>
	);
}
