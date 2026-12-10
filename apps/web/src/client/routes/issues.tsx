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
import { CircleDot, MessageSquare } from "@nocoo/basalt/icons";
import { useMemo, useState } from "react";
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
	CountBars,
	OverviewCard,
} from "../components/layout/overview-cards";
import { ListPageSkeleton } from "../components/layout/page-skeleton";
import { ProjectLink } from "../components/layout/project-identity";
import { RepositoryScopeFilter } from "../components/layout/repository-scope";
import {
	SnapshotPage,
	useFactoryTrend,
	useFilterPicks,
	useSnapshotState,
} from "../components/layout/snapshot-page";
import {
	LabelChips,
	PersonCell,
	RecordTitleCell,
	RelativeTime,
	SortButton,
} from "../components/layout/table-chrome";
import { FLOW_COLORS } from "../lib/chart-theme";
import { DATE_CELL, formatCount, NUM_HEAD } from "../lib/format";
import { PAGE_DESCRIPTIONS } from "../lib/navigation";
import { type WorkFilters, workBoard } from "../viewmodels/boards";
import { AGE_BUCKETS, shortRepo } from "../viewmodels/overview";
import { type IssueSort, loadIssues, visibleIssues } from "../viewmodels/work-items";
import { FlowStockChart } from "./factory-story";

const NO_FILTERS: WorkFilters = { repo: "", label: "", author: "", age: "" };
const FILTER_LABELS = { repo: "仓库", label: "标签", author: "作者", age: "年龄" };
const AGE_LABEL = (key: string) => AGE_BUCKETS.find((b) => b.key === key)?.label ?? key;

export function IssuesPage() {
	const [query, setQuery] = useState("");
	const [sort, setSort] = useState<IssueSort>("updated");
	const { picked, pick, clear } = useFilterPicks(NO_FILTERS);
	const [snap] = useSnapshotState(loadIssues);
	const { days, freshness } = useFactoryTrend();
	const board = useMemo(
		() => (snap && !("missing" in snap) ? workBoard(snap.issues, snap.fetched_at, picked) : null),
		[snap, picked],
	);
	const rows = useMemo(
		() => (board ? visibleIssues(board.rows, query, sort) : []),
		[board, query, sort],
	);
	return (
		<SnapshotPage
			title="Issues"
			description={PAGE_DESCRIPTIONS["/issues"]}
			state={snap}
			skeleton={
				<ListPageSkeleton label="加载 Issues" cards={["columns", "rank", "bars"]} columns={5} />
			}
			filters={
				<FilterBar label="Issues 筛选" className="w-full">
					<SearchField
						value={query}
						onValueChange={setQuery}
						label="搜索 Issues"
						placeholder="搜索仓库或标题"
					/>
					<SegmentControl
						legend="排序"
						className={INLINE_SEGMENT}
						value={sort}
						onValueChange={(value) => setSort(value as IssueSort)}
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
						entries={[{ label: "Issues", at: data.fetched_at, freshness: data.freshness }]}
					/>
					<RepositoryScopeFilter />
					{data.truncated ? <CandyBadge tone="amber">已截断</CandyBadge> : null}
				</>
			)}
			scopeCount={(data) => data.freshness?.total ?? data.issues.length}
		>
			{(data) => {
				if (!board) return null;
				return (
					<>
						{days.length ? (
							<ChartBrick
								title="Issue 流量与存量"
								description="日终 open 存量由当前值按每日事件倒推。"
							>
								<DataTimeSource entries={[{ label: "活动统计", freshness }]} />
								<FlowStockChart days={days} kind="issues" />
							</ChartBrick>
						) : null}
						<div className="giraffe-stat-inline" data-testid="issue-summary">
							<span>
								<strong>{formatCount(board.rows.length)}</strong>
								{board.rows.length === board.total
									? "个 open Issue"
									: `/ ${formatCount(board.total)} 个 open Issue`}
							</span>
							<span>
								<strong>{formatCount(board.repoCount)}</strong>个仓库
							</span>
							<span>
								年龄中位数{" "}
								<strong>{board.medianAge === null ? "—" : `${board.medianAge} 天`}</strong>
							</span>
							<span>
								<strong>{formatCount(board.stale)}</strong>个超过 30 天
							</span>
							<span>
								<strong>{formatCount(board.discussed)}</strong>个有评论
							</span>
						</div>
						<div className="giraffe-overview">
							<OverviewCard title="积压年龄">
								<AgeStrip
									age={board.age}
									active={picked.age}
									onSelect={pick("age")}
									label="Issue 年龄分布"
								/>
							</OverviewCard>
							<OverviewCard title="按仓库">
								<Breakdown
									rows={board.repos.rows}
									max={board.repos.max}
									label="Issue 按仓库"
									active={picked.repo}
									onSelect={pick("repo")}
									format={shortRepo}
								/>
							</OverviewCard>
							<OverviewCard title="新增节奏与标签" hint="近 12 周新建且仍 open 的 Issue。">
								<CountBars
									data={board.weekly}
									series={[
										{ key: "y", label: "新建且仍 open", color: "var(--color-basalt-chart-5)" },
									]}
									label="近 12 周新建 Issue"
									className="h-28 w-full"
								/>
								<div className="mt-3">
									<Breakdown
										rows={board.labels.rows}
										max={board.labels.max}
										label="Issue 按标签"
										active={picked.label}
										onSelect={pick("label")}
										color={FLOW_COLORS.opened}
									/>
								</div>
							</OverviewCard>
						</div>
						<ActiveFilters
							filters={picked}
							labels={FILTER_LABELS}
							format={{ age: AGE_LABEL, repo: shortRepo }}
							onClear={clear}
						/>
						<SectionRule
							title={<IconLabel icon={CircleDot}>Issues</IconLabel>}
							actions={<ResultCount count={rows.length} total={data.issues.length} />}
						>
							<LayerCard>
								<LayerCard.Body {...(rows.length === 0 ? {} : { className: "p-0" })}>
									{rows.length === 0 ? (
										<EmptyState
											icon={<CircleDot />}
											title={query.trim() ? "没有匹配结果" : "没有打开的 Issue"}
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
										<TableScroll label="Issue 列表">
											<Table className="giraffe-data-table min-w-[760px]" data-testid="issue-list">
												<TableHeader>
													<TableRow>
														<TableHead data-grow>
															<SortButton
																label="Issue / 仓库"
																active={sort === "repo"}
																direction="asc"
																onClick={() => setSort("repo")}
															/>
														</TableHead>
														<TableHead>标签</TableHead>
														<TableHead>作者</TableHead>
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
															<TableCell className="w-[46%] min-w-64">
																<RecordTitleCell
																	icon={CircleDot}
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
																			{row.comments_count > 0 ? (
																				<>
																					<span aria-hidden="true">·</span>
																					<span className="inline-flex items-center gap-1 tabular-nums">
																						<MessageSquare
																							className="size-3 shrink-0"
																							aria-hidden="true"
																						/>
																						{formatCount(row.comments_count)}
																					</span>
																				</>
																			) : null}
																		</>
																	}
																/>
															</TableCell>
															<TableCell>
																<LabelChips labels={row.labels} />
															</TableCell>
															<TableCell>
																<PersonCell login={row.author_login} />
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
