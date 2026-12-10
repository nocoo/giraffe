import { Button, Tabs, TabsContent, TabsList, TabsTrigger } from "@nocoo/basalt";
import { Banner } from "@nocoo/basalt/components/banner";
import { LayerCard } from "@nocoo/basalt/components/layer-card";
import { PageHeader } from "@nocoo/basalt/components/page-header";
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
	CalendarClock,
	Check,
	Clock3,
	FolderSync,
	Info,
	LoaderCircle,
	Play,
	RefreshCw,
	Square,
} from "@nocoo/basalt/icons";
import { useEffect, useState, useSyncExternalStore } from "react";
import { CandyBadge } from "../components/layout/candy-badge";
import { TableScroll } from "../components/layout/collection-chrome";
import { EmptyState } from "../components/layout/empty-state";
import { RefreshSkeleton } from "../components/layout/page-skeleton";
import {
	RefreshParamFields,
	RefreshProgressBar,
	refreshStatusTone,
} from "../components/layout/refresh-fields";
import { useRefreshModel } from "../components/layout/refresh-provider";
import { NUM_CELL, NUM_HEAD } from "../lib/format";
import { isRemoteReadOnly } from "../lib/local-environment";
import {
	defaultRefreshParams,
	refreshActive,
	refreshStatus,
	validateRefreshParams,
} from "../viewmodels/refresh";
import {
	type RefreshCenterState,
	RefreshCenterViewModel,
	refreshCurrentStep,
	refreshHistoryRows,
	refreshProgressOf,
	refreshScopeLabel,
} from "../viewmodels/refresh-center";
import { RefreshRunDetails } from "./refresh-run-details";

type RefreshModel = NonNullable<ReturnType<typeof useRefreshModel>>;

function PlanForm({
	center,
	live,
}: {
	center: RefreshCenterViewModel;
	live: RefreshCenterState["live"];
}) {
	const [params, setParams] = useState(defaultRefreshParams);
	const readOnly = isRemoteReadOnly();
	const invalid = validateRefreshParams(params);
	const busy = live.starting || refreshActive(live.run);
	const disabled =
		busy || live.loading || live.reading || !live.ready || !live.available || readOnly;
	return (
		<LayerCard>
			<LayerCard.Body>
				<form
					className="space-y-4"
					aria-label="发起统一刷新"
					onSubmit={(event) => {
						event.preventDefault();
						if (disabled || invalid) return;
						void center.start(params);
					}}
				>
					<p className="text-sm text-basalt-muted-foreground">
						留空刷新默认范围（星标及上海当日新仓库），不自动加星。
					</p>
					<RefreshParamFields
						idPrefix="refresh"
						params={params}
						onChange={setParams}
						timezoneLabel="显示与缓存时区"
						showRepo
					/>
					<p className="text-xs text-basalt-muted-foreground">仅刷新已结束的自然日，最多 31 天。</p>
					{invalid ? (
						<p className="text-xs text-basalt-danger" role="status">
							{invalid}
						</p>
					) : null}
					{readOnly ? (
						<p className="text-xs text-basalt-muted-foreground">
							线上数据为只读，请切回 Local 后刷新。
						</p>
					) : null}
					{!live.available ? (
						<p className="text-xs text-basalt-muted-foreground">
							当前采集不可用，已有快照仍可查看。
						</p>
					) : null}
					<div className="flex flex-wrap items-center justify-between gap-3 border-t border-basalt-border pt-3">
						<p className="text-xs text-basalt-muted-foreground">任务在后台执行，离开页面不影响。</p>
						<Button type="submit" size="sm" disabled={disabled || Boolean(invalid)}>
							<Play className="size-3.5" aria-hidden="true" />
							{live.starting ? "正在发起…" : busy ? "刷新进行中" : "开始刷新"}
						</Button>
					</div>
				</form>
			</LayerCard.Body>
		</LayerCard>
	);
}

function RefreshCenterBody({ center }: { center: RefreshCenterViewModel }) {
	const state = useSyncExternalStore(center.subscribe, center.getSnapshot, center.getSnapshot);
	const [tab, setTab] = useState("progress");
	const current = state.live.run;
	const historyRows = refreshHistoryRows(state.runs, state.now);
	const currentProgress = current ? refreshProgressOf(current) : null;
	const currentActive = refreshActive(current);
	const bannerIcon = currentActive ? (
		<LoaderCircle className="animate-spin" aria-hidden="true" />
	) : current?.status === "failed" || current?.status === "partial" ? (
		<AlertCircle aria-hidden="true" />
	) : (
		<Check aria-hidden="true" />
	);
	return (
		<div className="space-y-basalt-layout tabular-nums">
			<PageHeader
				title="刷新中心"
				description="统一管理账号 A、仓库 B 的刷新进度、运行记录与每日自动计划"
			/>
			<section className="space-y-2" aria-label="当前刷新状态">
				<Banner
					size="sm"
					tone={current?.status === "failed" ? "warning" : "neutral"}
					icon={bannerIcon}
					description={
						current ? (
							<div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
								<strong className="text-sm font-medium text-basalt-foreground">
									{refreshStatus(current)} · {refreshScopeLabel(current)}
								</strong>
								<span>{refreshCurrentStep(current)}</span>
								<span className="text-basalt-muted-foreground">
									{current.params.since} → {current.params.until} · {current.params.timezone}
								</span>
							</div>
						) : (
							<div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
								<strong className="text-sm font-medium text-basalt-foreground">
									还没有刷新记录
								</strong>
								<span>发起刷新后将在此展示进度与历史记录。</span>
							</div>
						)
					}
					action={
						<Banner.Action variant="ghost" onClick={() => void center.refreshAll()}>
							<RefreshCw aria-hidden="true" />
							更新状态
						</Banner.Action>
					}
				/>
				{current && currentActive ? (
					<div className="flex flex-wrap items-center gap-3 rounded-md border border-basalt-border bg-basalt-secondary/60 px-3.5 py-2 text-xs">
						<div className="flex items-center gap-1.5 text-basalt-foreground" role="status">
							<Clock3 className="size-3.5 shrink-0" aria-hidden="true" />
							<span>{refreshCurrentStep(current)}</span>
						</div>
						<RefreshProgressBar run={current} label="当前刷新进度" />
						<span className="text-basalt-muted-foreground">
							{currentProgress?.processed} / {currentProgress?.total} 步
						</span>
						<Button
							variant="ghost"
							size="sm"
							disabled={!refreshActive(current) || current.cancelRequested || state.live.cancelling}
							onClick={() => void center.cancel()}
						>
							<Square className="size-3.5" aria-hidden="true" />
							{current.cancelRequested
								? "等待停止"
								: state.live.cancelling
									? "正在取消…"
									: "结束刷新"}
						</Button>
					</div>
				) : null}
			</section>
			<section aria-label="刷新管理">
				<Tabs value={tab} onValueChange={setTab} className="space-y-basalt-layout">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<TabsList aria-label="刷新中心功能">
							<TabsTrigger value="progress">刷新进度</TabsTrigger>
							<TabsTrigger value="plan">发起刷新</TabsTrigger>
							<TabsTrigger value="schedule">自动刷新</TabsTrigger>
						</TabsList>
						<span className="text-xs text-basalt-muted-foreground">
							{state.runs.length} 次运行 · {current?.repos.length ?? 0} 个仓库
						</span>
					</div>
					{state.live.error ? (
						<Banner
							role="alert"
							size="sm"
							tone="danger"
							icon={<AlertCircle aria-hidden="true" />}
							description={state.live.error}
							action={
								<Banner.Action variant="secondary" onClick={() => void center.refreshAll()}>
									重试读取
								</Banner.Action>
							}
						/>
					) : null}
					{state.error ? (
						<Banner
							role="alert"
							size="sm"
							tone="danger"
							icon={<AlertCircle aria-hidden="true" />}
							description={state.error}
							action={
								<Banner.Action variant="secondary" onClick={() => void center.load()}>
									重试读取记录
								</Banner.Action>
							}
						/>
					) : null}
					<TabsContent value="progress" className="space-y-basalt-layout">
						<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-basalt-muted-foreground">
							<span role="status">
								{state.loading && !state.runs.length
									? "正在读取刷新记录…"
									: state.selectedId
										? "正在查看历史运行"
										: ""}
							</span>
							<div className="flex items-center gap-2">
								{state.selectedId ? (
									<Button size="sm" variant="ghost" onClick={() => center.select("")}>
										回到当前
									</Button>
								) : null}
								<Button size="sm" variant="ghost" onClick={() => void center.refreshAll()}>
									<RefreshCw className="size-3.5" aria-hidden="true" />
									更新记录
								</Button>
							</div>
						</div>
						{state.selected ? (
							<RefreshRunDetails
								key={state.selected.id}
								run={state.selected}
								now={state.now}
								{...(current?.id === state.selected.id
									? { onCancel: () => void center.cancel() }
									: {})}
								cancelling={state.live.cancelling}
							/>
						) : state.loading ? (
							<RefreshSkeleton label="加载刷新记录" />
						) : (
							<EmptyState
								icon={<FolderSync aria-hidden="true" />}
								title="还没有刷新记录"
								description="发起首次刷新后将在此保留进度与历史记录。"
								action={
									<Button size="sm" onClick={() => setTab("plan")}>
										发起第一次刷新
									</Button>
								}
							/>
						)}
						{state.runs.length ? (
							<LayerCard aria-label="刷新记录">
								<LayerCard.Header>
									<h3 className="text-base font-semibold">运行记录</h3>
									<span className="text-xs text-basalt-muted-foreground">最近 50 次</span>
								</LayerCard.Header>
								<LayerCard.Body className="p-0">
									<TableScroll label="刷新记录">
										<Table>
											<TableHeader>
												<TableRow>
													<TableHead>时间</TableHead>
													<TableHead>状态</TableHead>
													<TableHead>范围</TableHead>
													<TableHead className={NUM_HEAD}>耗时</TableHead>
													<TableHead className={NUM_HEAD}>请求</TableHead>
													<TableHead>问题仓库</TableHead>
													<TableHead />
												</TableRow>
											</TableHeader>
											<TableBody>
												{historyRows.map((row, index) => {
													const run = state.runs[index];
													if (!run) return null;
													const viewing = state.selected?.id === row.id;
													return (
														<TableRow
															key={row.id}
															aria-current={viewing ? "true" : undefined}
															{...(viewing ? { className: "bg-basalt-primary/10" } : {})}
														>
															<TableCell className="whitespace-nowrap">{row.at}</TableCell>
															<TableCell>
																<CandyBadge tone={refreshStatusTone(run.status)}>
																	{row.status}
																</CandyBadge>
															</TableCell>
															<TableCell>
																<span className="block">{row.scope}</span>
																<span className="block text-xs text-basalt-muted-foreground">
																	{run.trigger === "scheduled" ? "每日自动" : "手动"} ·{" "}
																	{run.completedRepos} / {run.repos.length} 仓库
																</span>
															</TableCell>
															<TableCell className={NUM_CELL}>{row.duration}</TableCell>
															<TableCell className={NUM_CELL}>{row.requests}</TableCell>
															<TableCell>
																<span
																	className="block max-w-56 truncate text-xs"
																	title={row.problems}
																>
																	{row.problems}
																</span>
															</TableCell>
															<TableCell className="text-right">
																<Button
																	size="sm"
																	variant="ghost"
																	aria-label={`查看 ${row.at} 的运行详情`}
																	onClick={() =>
																		center.select(row.id === current?.id ? "" : row.id)
																	}
																>
																	{viewing ? "查看中" : "查看"}
																</Button>
															</TableCell>
														</TableRow>
													);
												})}
											</TableBody>
										</Table>
									</TableScroll>
								</LayerCard.Body>
							</LayerCard>
						) : null}
					</TabsContent>
					<TabsContent value="plan" className="space-y-basalt-layout">
						<PlanForm center={center} live={state.live} />
					</TabsContent>
					<TabsContent value="schedule" className="space-y-basalt-layout">
						<LayerCard>
							<LayerCard.Body className="space-y-4">
								<div className="flex flex-wrap items-center justify-between gap-2">
									<p className="text-sm text-basalt-foreground">每日北京时间 03:00 自动执行。</p>
									<CandyBadge tone="green">
										<CalendarClock aria-hidden="true" />
										每日 03:00
									</CandyBadge>
								</div>
								<div className="grid gap-3 md:grid-cols-2">
									<div className="rounded-md border border-basalt-border p-3">
										<h4 className="text-sm font-medium">每日 03:00 Asia/Shanghai</h4>
										<p className="mt-1 text-xs text-basalt-muted-foreground">
											同账号当日自动去重；已有任务进行时排队执行。
										</p>
									</div>
									<div className="rounded-md border border-basalt-border p-3">
										<h4 className="text-sm font-medium">默认范围</h4>
										<p className="mt-1 text-xs text-basalt-muted-foreground">
											星标仓库及上海当日未观测的新建非 fork 仓库，不自动加星。
										</p>
									</div>
								</div>
								<p className="text-xs text-basalt-muted-foreground">
									<Info className="mr-1 inline size-3.5 align-[-2px]" aria-hidden="true" />
									计划时间固定，临时补采请使用「发起刷新」。
								</p>
							</LayerCard.Body>
						</LayerCard>
					</TabsContent>
				</Tabs>
			</section>
		</div>
	);
}

export function RefreshCenter({ model }: { model: RefreshModel }) {
	const [center, setCenter] = useState<RefreshCenterViewModel | null>(null);
	useEffect(() => {
		const next = new RefreshCenterViewModel(model);
		setCenter(next);
		return () => next.dispose();
	}, [model]);
	if (!center) return <RefreshSkeleton label="加载刷新中心" />;
	return <RefreshCenterBody center={center} />;
}

export function RefreshPage() {
	const model = useRefreshModel();
	if (!model) return <RefreshSkeleton label="加载刷新中心" />;
	return <RefreshCenter model={model} />;
}
