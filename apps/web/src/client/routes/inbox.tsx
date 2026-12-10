import { Button, SegmentControl, toast } from "@nocoo/basalt";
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
import { TablePager } from "@nocoo/basalt/components/table-pager";
import { Bell, CheckCheck, Inbox, MailCheck, MailOpen } from "@nocoo/basalt/icons";
import { useMemo, useState } from "react";
import { CandyBadge } from "../components/layout/candy-badge";
import { INLINE_SEGMENT, ResultCount, TableScroll } from "../components/layout/collection-chrome";
import { DataTimeSource } from "../components/layout/data-time";
import { EmptyState } from "../components/layout/empty-state";
import { IconLabel } from "../components/layout/icon-label";
import {
	ActiveFilters,
	Breakdown,
	CountBars,
	OverviewCard,
} from "../components/layout/overview-cards";
import { ListPageSkeleton } from "../components/layout/page-skeleton";
import { ProjectLink } from "../components/layout/project-identity";
import { RepositoryScopeFilter, useRepositoryScope } from "../components/layout/repository-scope";
import { SnapshotPage, useFilterPicks, useSnapshotState } from "../components/layout/snapshot-page";
import { RecordTitleCell, RelativeTime } from "../components/layout/table-chrome";
import { chartColor } from "../lib/chart-theme";
import {
	DATE_CELL,
	formatCount,
	formatDate,
	formatDayRange,
	NUM_HEAD,
	reasonBadgeVariant,
} from "../lib/format";
import { PAGE_DESCRIPTIONS } from "../lib/navigation";
import { inboxBoard, primaryOwner } from "../viewmodels/boards";
import { loadInbox, markRead, markReadAll } from "../viewmodels/inbox";
import { shortRepo } from "../viewmodels/overview";

const NO_FILTERS = { reason: "", repo: "", unread: "" };
const PAGE_SIZE = 50;

export function InboxPage() {
	const scope = useRepositoryScope();
	const [marking, setMarking] = useState<string | null>(null);
	const [page, setPage] = useState(1);
	const [snap, setSnap, onLoadError] = useSnapshotState(loadInbox, marking === null);
	const { picked, pick, clear } = useFilterPicks(NO_FILTERS, () => setPage(1));
	const board = useMemo(
		() =>
			snap && !("missing" in snap)
				? inboxBoard(snap.notifications, snap.fetched_at, primaryOwner(snap.notifications), picked)
				: null,
		[snap, picked],
	);
	return (
		<SnapshotPage
			title="通知"
			description={PAGE_DESCRIPTIONS["/inbox"]}
			state={snap}
			skeleton={<ListPageSkeleton label="加载通知" cards={["bars", "rank", "rank"]} columns={5} />}
			actions={(data) => {
				const unread = data.notifications.filter((row) => row.unread).length;
				return (
					<>
						<DataTimeSource
							entries={[{ label: "通知", at: data.fetched_at, freshness: data.freshness }]}
						/>
						<RepositoryScopeFilter />
						{data.truncated ? <CandyBadge tone="amber">已截断</CandyBadge> : null}
						<Button
							type="button"
							size="sm"
							icon={<CheckCheck className="size-3.5" aria-hidden="true" />}
							loading={marking === "all"}
							disabled={unread === 0 || marking !== null}
							onClick={() => {
								setMarking("all");
								void markReadAll(data.account_id, scope)
									.then((next) => {
										toast.success(
											scope === "starred"
												? "已将当前星标范围通知标为已读"
												: "已将此账号全部通知标为已读",
										);
										setSnap(next);
									})
									.catch(onLoadError)
									.finally(() => setMarking(null));
							}}
						>
							{scope === "starred" ? "当前范围已读" : "账号全部已读"}
						</Button>
					</>
				);
			}}
			scopeCount={(data) => data.freshness?.total ?? data.notifications.length}
		>
			{(data) => {
				if (!board) return null;
				const unread = data.notifications.filter((row) => row.unread).length;
				const pages = Math.max(1, Math.ceil(board.rows.length / PAGE_SIZE));
				const current = Math.min(page, pages);
				const rows = board.rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
				const reasonColor = (reason: string) => chartColor(board.daily.keys.indexOf(reason));
				const ownerPrefix = `${primaryOwner(data.notifications)}/`;
				return (
					<>
						<div className="giraffe-stat-inline">
							<span>
								<strong>{formatCount(unread)}</strong>未读 /{" "}
								{formatCount(data.notifications.length)} 条
							</span>
							<span>
								<strong>
									{formatCount(board.repos.rows.reduce((n, r) => n + (r.other ?? 1), 0))}
								</strong>
								个仓库
							</span>
							<span>
								<strong>{formatCount(board.external)}</strong>条来自他人仓库
							</span>
						</div>
						{data.notifications.length ? (
							<>
								<div className="giraffe-overview">
									<OverviewCard title="近 30 天通知">
										<CountBars
											data={board.daily.points}
											series={board.daily.keys.map((k) => ({
												key: k,
												label: k,
												color: reasonColor(k),
											}))}
											label="近 30 天通知按原因"
											xFormat={(v) => formatDate(v).slice(5, 10)}
											tooltipFormat={(v) => formatDayRange(v)}
											className="h-56 w-full"
										/>
									</OverviewCard>
									<OverviewCard
										title="按原因"
										hint="author 为你创建的线程，subscribed 为关注仓库。"
									>
										<Breakdown
											rows={board.reasons.rows.map((r) => ({ ...r, color: reasonColor(r.name) }))}
											max={board.reasons.max}
											label="通知按原因"
											active={picked.reason}
											onSelect={pick("reason")}
										/>
									</OverviewCard>
									<OverviewCard title="按仓库">
										<Breakdown
											rows={board.repos.rows}
											max={board.repos.max}
											label="通知按仓库"
											active={picked.repo}
											onSelect={pick("repo")}
											format={(name) => (name.startsWith(ownerPrefix) ? shortRepo(name) : name)}
										/>
									</OverviewCard>
								</div>
								<ActiveFilters
									filters={picked}
									labels={{ reason: "原因", repo: "仓库", unread: "状态" }}
									format={{ unread: (v) => (v === "unread" ? "未读" : "已读") }}
									onClear={clear}
								/>
							</>
						) : null}
						<SectionRule
							title={<IconLabel icon={Inbox}>收件箱</IconLabel>}
							actions={
								<>
									<ResultCount count={board.rows.length} total={data.notifications.length} />
									<SegmentControl
										legend="阅读状态"
										className={INLINE_SEGMENT}
										value={picked.unread || "all"}
										onValueChange={(value) => pick("unread")(value === "all" ? "" : value)}
										options={[
											{ value: "all", label: "全部" },
											{ value: "unread", label: "未读" },
											{ value: "read", label: "已读" },
										]}
									/>
								</>
							}
						>
							<LayerCard>
								<LayerCard.Body {...(rows.length === 0 ? {} : { className: "p-0" })}>
									{rows.length === 0 ? (
										<EmptyState
											icon={<Inbox />}
											title={data.notifications.length ? "没有符合筛选的通知" : "收件箱为空"}
											action={
												data.notifications.length ? (
													<Button variant="secondary" size="sm" onClick={() => clear()}>
														清除筛选
													</Button>
												) : undefined
											}
										/>
									) : (
										<>
											<TableScroll label="通知列表">
												<Table
													className="giraffe-data-table min-w-[760px]"
													data-testid="inbox-list"
												>
													<TableHeader>
														<TableRow>
															<TableHead>状态</TableHead>
															<TableHead data-grow>通知 / 仓库</TableHead>
															<TableHead>原因</TableHead>
															<TableHead className={NUM_HEAD}>时间</TableHead>
															<TableHead className="text-right">操作</TableHead>
														</TableRow>
													</TableHeader>
													<TableBody>
														{rows.map((row) => (
															<TableRow
																key={row.id}
																{...(row.unread ? { variant: "selected" } : {})}
															>
																<TableCell>
																	{row.unread ? (
																		<CandyBadge tone="sky" dot>
																			未读
																		</CandyBadge>
																	) : (
																		<span className="text-basalt-muted-foreground">已读</span>
																	)}
																</TableCell>
																<TableCell className="w-[48%] min-w-64">
																	<RecordTitleCell
																		icon={row.unread ? Bell : MailOpen}
																		iconClassName={
																			row.unread
																				? "text-basalt-primary"
																				: "text-basalt-muted-foreground"
																		}
																		href={row.url}
																		title={row.title}
																		titleClassName={row.unread ? "font-semibold" : "font-medium"}
																		meta={
																			<ProjectLink
																				repo={row.name_with_owner}
																				className="text-xs font-normal text-basalt-muted-foreground"
																			/>
																		}
																	/>
																</TableCell>
																<TableCell>
																	<CandyBadge tone={reasonBadgeVariant(row.reason)}>
																		{row.reason}
																	</CandyBadge>
																</TableCell>
																<TableCell className={DATE_CELL}>
																	<RelativeTime value={row.updated_at} withIcon />
																</TableCell>
																<TableCell className="text-right">
																	{row.unread ? (
																		<Button
																			type="button"
																			variant="secondary"
																			size="sm"
																			icon={<MailCheck className="size-3.5" aria-hidden="true" />}
																			loading={marking === row.id}
																			disabled={marking !== null}
																			onClick={() => {
																				setMarking(row.id);
																				void markRead(row.id, data.account_id, scope)
																					.then((next) => {
																						toast.success("已标为已读");
																						setSnap(next);
																					})
																					.catch(onLoadError)
																					.finally(() => setMarking(null));
																			}}
																		>
																			标为已读
																		</Button>
																	) : null}
																</TableCell>
															</TableRow>
														))}
													</TableBody>
												</Table>
											</TableScroll>
											{pages > 1 ? (
												<TablePager
													className="px-4 py-3"
													page={current}
													pageSize={PAGE_SIZE}
													totalCount={board.rows.length}
													onPageChange={setPage}
												/>
											) : null}
										</>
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
