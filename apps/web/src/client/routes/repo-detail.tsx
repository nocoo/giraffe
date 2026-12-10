import { Button, Link, Tabs, TabsContent, TabsList, TabsTrigger, toast } from "@nocoo/basalt";
import { BAR_RADIUS } from "@nocoo/basalt/components/chart";
import { Code } from "@nocoo/basalt/components/code";
import { DescriptionList } from "@nocoo/basalt/components/description-list";
import { LayerCard } from "@nocoo/basalt/components/layer-card";
import { PageHeader } from "@nocoo/basalt/components/page-header";
import { ScrollArea } from "@nocoo/basalt/components/scroll-area";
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
	Box,
	Bug,
	CircleDot,
	Code2,
	Download,
	ExternalLink,
	Eye,
	Factory,
	FolderDown,
	GitFork,
	GitPullRequest,
	Play,
	ShieldAlert,
	ShieldCheck,
	Star,
	Tag,
	Users,
} from "@nocoo/basalt/icons";
import { type ReactNode, useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import {
	FACTORY_STREAMS,
	type FactoryRepo,
	type FactorySnapshot,
	type FactoryStreamName,
} from "../../lib/factory-types";
import { UserChip } from "../components/github-user";
import { CandyBadge } from "../components/layout/candy-badge";
import { ChartBrick, ChartEmpty, ChartRow } from "../components/layout/chart-brick";
import { AreaChart, DonutChart, TimeSeriesChart } from "../components/layout/charts";
import { TableScroll } from "../components/layout/collection-chrome";
import { DataTimeSource } from "../components/layout/data-time";
import { EmptyState } from "../components/layout/empty-state";
import { Kpi, KpiRow } from "../components/layout/kpi";
import {
	ChartSkeleton,
	DetailSkeleton,
	PeopleSkeleton,
	RepoDetailSkeleton,
	TableSkeleton,
} from "../components/layout/page-skeleton";
import { ProjectLinks, ProjectName } from "../components/layout/project-identity";
import { RefreshControl } from "../components/layout/refresh-control";
import { SnapshotPending } from "../components/layout/snapshot-pending";
import {
	ChurnMeter,
	LabelChips,
	PersonCell,
	RelativeTime,
} from "../components/layout/table-chrome";
import { useProjectIdentity } from "../components/layout/use-project-identity";
import { useSnapshotRead } from "../components/layout/use-snapshot-read";
import { RepoAgentStateCard } from "../components/repo-agent-state";
import { RepoMetaCard } from "../components/repo-meta";
import { categoryColor, chartColor, FLOW_COLORS } from "../lib/chart-theme";
import { catchLoad } from "../lib/error-ui";
import {
	churnFilled,
	conclusionBadgeVariant,
	DATE_CELL,
	formatConclusion,
	formatCount,
	formatDate,
	formatDayRange,
	formatReview,
	formatRunStatus,
	NUM_CELL,
	NUM_HEAD,
	reviewBadgeVariant,
} from "../lib/format";
import { repoActivityBoard, repoFactorySeries } from "../viewmodels/boards";
import { factoryFreshness, loadFactory } from "../viewmodels/factory";
import type { IssuesSnapshot } from "../viewmodels/issues";
import type { PullsSnapshot } from "../viewmodels/pulls";
import {
	isValidRepoPart,
	loadRepoTab,
	REPO_TABS,
	type RepoActions,
	type RepoContributors,
	type RepoDetails,
	type RepoLanguages,
	type RepoReleases,
	type RepoSecurity,
	type RepoTab,
	type RepoTraffic,
	sortedLanguages,
	trafficForbidden,
	trafficPoints,
} from "../viewmodels/repo-detail";
import { securityKpi } from "../viewmodels/security";
import { RepoFactoryTab } from "./repo-factory";
import { RepoCurrentActivity } from "./today";

const RUN_OUTCOMES = [
	{ key: "success", label: "成功", color: "var(--color-basalt-chart-5)" },
	{ key: "failure", label: "失败", color: "hsl(var(--basalt-accent-8))" },
	{ key: "other", label: "取消 / 跳过", color: "var(--color-basalt-muted-foreground)" },
	{ key: "pending", label: "进行中", color: FLOW_COLORS.opened },
];

function RepoActivityChart({ days }: { days: ReturnType<typeof repoFactorySeries> }) {
	return (
		<TimeSeriesChart
			data={days}
			ariaLabel={`仓库 ${days.length} 天活动`}
			className="h-64 w-full"
			margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
			legend={{
				shape: "line",
				items: [
					{ key: "commits", label: "提交", color: FLOW_COLORS.commits },
					{ key: "prMerged", label: "合并 PR", color: FLOW_COLORS.merged },
					{ key: "ciRate", label: "CI 7 日成功率 · 右轴", color: FLOW_COLORS.release },
				],
			}}
			summary={
				<span className="sr-only">
					每日提交与合并 PR（左轴），截至当日 7 天 CI 成功率（右轴）。
				</span>
			}
			leftAxis={{ width: 32 }}
			rightAxis={{ domain: [0, 1], tickFormatter: (v) => `${Math.round(v * 100)}%` }}
			tooltipTitle={(d) => formatDayRange(d.x, d.x, d.timezone)}
			tooltipRows={[
				{ label: "提交", color: FLOW_COLORS.commits, value: (d) => formatCount(d.commits) },
				{ label: "合并 PR", color: FLOW_COLORS.merged, value: (d) => formatCount(d.prMerged) },
				{
					label: "新开 / 关闭 Issue",
					hideIndicator: true,
					value: (d) => `${formatCount(d.issueOpened)} / ${formatCount(d.issueClosed)}`,
				},
				{
					label: "CI 7 日成功率",
					color: FLOW_COLORS.release,
					value: (d) => (d.ciRate === null ? "—" : `${Math.round(d.ciRate * 100)}%`),
				},
			]}
			bars={[
				{ key: "commits", color: FLOW_COLORS.commits, radius: BAR_RADIUS.vertical },
				{ key: "prMerged", color: FLOW_COLORS.merged, radius: BAR_RADIUS.vertical },
			]}
			lines={[{ key: "ciRate", color: FLOW_COLORS.release, type: "monotone" }]}
		/>
	);
}

function RunOutcomeChart({ ci }: { ci: ReturnType<typeof repoActivityBoard>["ci"] }) {
	return (
		<TimeSeriesChart
			data={ci.daily.points}
			ariaLabel="近 30 天工作流结果"
			className="h-44 w-full"
			minTickGap={20}
			margin={{ top: 6, right: 4, bottom: 0, left: 0 }}
			barCategoryGap={2}
			leftAxis={{ width: 28 }}
			legend={{ shape: "bar", items: RUN_OUTCOMES }}
			summary={<span className="sr-only">每日工作流运行按结果堆叠，最新 100 次运行。</span>}
			tooltipFormatter={formatCount}
			tooltipLabelFormatter={(value) => formatDayRange(value)}
			bars={RUN_OUTCOMES.map((o, i) => ({
				key: o.key,
				name: o.label,
				stackId: "o",
				color: o.color,
				...(i === RUN_OUTCOMES.length - 1 ? { radius: BAR_RADIUS.vertical } : {}),
			}))}
		/>
	);
}

function ReleaseTimeline({
	releases,
}: {
	releases: ReturnType<typeof repoActivityBoard>["releases"];
}) {
	const items = releases.timeline;
	if (!items.length) return null;
	const first = Date.parse(items[0]?.at ?? "");
	const span = Math.max(1, Date.parse(items.at(-1)?.at ?? "") - first);
	return (
		<div
			className="giraffe-release-line"
			role="img"
			aria-label={`${items.length} 个版本，从 ${formatDate(items[0]?.at)} 到 ${formatDate(items.at(-1)?.at)}`}
		>
			<span className="giraffe-release-axis" aria-hidden="true" />
			{items.map((r, i) => (
				<span
					key={r.tag}
					className="giraffe-release-dot"
					data-prerelease={r.prerelease || undefined}
					style={{
						left: `${items.length === 1 ? 50 : ((Date.parse(r.at) - first) / span) * 100}%`,
					}}
					title={`${r.tag} · ${formatDate(r.at)}${r.prerelease ? " · 预发布" : ""}`}
				>
					{i === 0 || i === items.length - 1 || items.length <= 8 ? (
						<small aria-hidden="true">{formatDate(r.at).slice(5, 10)}</small>
					) : null}
				</span>
			))}
			<div className="giraffe-release-ends" aria-hidden="true">
				<span>最早 {items[0]?.tag}</span>
				<span>最新 {items.at(-1)?.tag}</span>
			</div>
		</div>
	);
}

const DETAIL_TABS = [...REPO_TABS, "factory"] as const;
type DetailTab = RepoTab | "factory";

async function fetchTab<T extends { account_id: string }>(
	owner: string,
	name: string,
	tab: RepoTab,
): Promise<T | { missing: true }> {
	const first = await loadRepoTab<T>(owner, name, tab);
	if ("invalid" in first) {
		return { missing: true };
	}
	return first;
}

function useRepoTabRead<Value extends { account_id: string }>(
	owner: string,
	name: string,
	tab: RepoTab,
	receive: (value: Value | { missing: true }) => void,
	enabled: boolean,
) {
	useSnapshotRead(
		() => fetchTab<Value>(owner, name, tab),
		receive,
		(error) => {
			const missing = catchLoad(error, (message) => toast.danger(message));
			if (missing) receive(missing);
		},
		enabled,
		true,
		`${owner}/${name}/${tab}`,
	);
}

function TabWell({ children, flush = false }: { children: ReactNode; flush?: boolean }) {
	return (
		<LayerCard>
			<LayerCard.Body {...(flush ? { className: "p-0" } : {})}>
				{flush ? <TableScroll label="仓库数据">{children}</TableScroll> : children}
			</LayerCard.Body>
		</LayerCard>
	);
}

export function RepoDetailPage() {
	const params = useParams();
	const owner = params.owner ?? "";
	const name = params.name ?? "";
	const identity = useProjectIdentity(`${owner}/${name}`);
	const valid = isValidRepoPart(owner) && isValidRepoPart(name);
	const [search, setSearch] = useSearchParams();
	const tabParam = search.get("tab");
	const tab: DetailTab = DETAIL_TABS.includes(tabParam as never)
		? (tabParam as DetailTab)
		: "details";
	const streamParam = search.get("stream");
	const stream: FactoryStreamName = FACTORY_STREAMS.includes(streamParam as FactoryStreamName)
		? (streamParam as FactoryStreamName)
		: "prs";
	const setTab = (next: DetailTab) =>
		setSearch(
			(old) => {
				const params = new URLSearchParams(old);
				if (next === "details") params.delete("tab");
				else params.set("tab", next);
				if (next !== "factory") params.delete("stream");
				params.delete("state");
				params.delete("day");
				params.delete("page");
				return params;
			},
			{ replace: true },
		);
	const setStream = (next: FactoryStreamName) =>
		setSearch(
			(old) => {
				const params = new URLSearchParams(old);
				params.set("stream", next);
				params.delete("state");
				params.delete("day");
				params.delete("page");
				return params;
			},
			{ replace: true },
		);
	const [snap, setSnap] = useState<RepoDetails | { missing: true } | { invalid: true } | null>(
		null,
	);
	const [security, setSecurity] = useState<RepoSecurity | { missing: true } | null>(null);
	const [traffic, setTraffic] = useState<RepoTraffic | { missing: true } | null>(null);
	const [actions, setActions] = useState<RepoActions | { missing: true } | null>(null);
	const [releases, setReleases] = useState<RepoReleases | { missing: true } | null>(null);
	const [issues, setIssues] = useState<IssuesSnapshot | { missing: true } | null>(null);
	const [pulls, setPulls] = useState<PullsSnapshot | { missing: true } | null>(null);
	const [languages, setLanguages] = useState<RepoLanguages | { missing: true } | null>(null);
	const [contributors, setContributors] = useState<RepoContributors | { missing: true } | null>(
		null,
	);
	const [factory, setFactory] = useState<{ snap: FactorySnapshot; repo: FactoryRepo } | null>(null);
	useEffect(() => {
		setSnap(isValidRepoPart(owner) && isValidRepoPart(name) ? null : { invalid: true });
		setFactory(null);
		setSecurity(null);
		setTraffic(null);
		setActions(null);
		setReleases(null);
		setIssues(null);
		setPulls(null);
		setLanguages(null);
		setContributors(null);
	}, [owner, name]);
	useRepoTabRead<RepoDetails>(owner, name, "details", setSnap, valid);
	useRepoTabRead<RepoSecurity>(owner, name, "security", setSecurity, valid && tab === "security");
	useRepoTabRead<RepoTraffic>(owner, name, "traffic", setTraffic, valid && tab === "traffic");
	useRepoTabRead<RepoActions>(
		owner,
		name,
		"actions",
		setActions,
		valid && (tab === "actions" || tab === "details"),
	);
	useRepoTabRead<RepoReleases>(
		owner,
		name,
		"releases",
		setReleases,
		valid && (tab === "releases" || tab === "details"),
	);
	useRepoTabRead<IssuesSnapshot>(owner, name, "issues", setIssues, valid && tab === "issues");
	useRepoTabRead<PullsSnapshot>(owner, name, "prs", setPulls, valid && tab === "prs");
	useRepoTabRead<RepoLanguages>(
		owner,
		name,
		"languages",
		setLanguages,
		valid && tab === "languages",
	);
	useRepoTabRead<RepoContributors>(
		owner,
		name,
		"contributors",
		setContributors,
		valid && tab === "contributors",
	);
	useSnapshotRead(
		() => loadFactory("all"),
		(value) => {
			const repo =
				"missing" in value
					? null
					: value.repos.find(
							(item) => item.name.toLowerCase() === `${owner}/${name}`.toLowerCase(),
						);
			setFactory(repo && !("missing" in value) ? { snap: value, repo } : null);
		},
		() => undefined,
		valid,
		true,
		`${owner}/${name}/factory`,
	);

	if (!valid || (snap && "invalid" in snap)) {
		return (
			<div className="space-y-basalt-layout-sm">
				<PageHeader title="仓库" />
				<TabWell>
					<EmptyState
						icon={<Box />}
						title="无效仓库"
						description="owner 或 name 不符合 GitHub 规则。"
					/>
				</TabWell>
			</div>
		);
	}

	if (snap && "missing" in snap) {
		return (
			<div className="space-y-basalt-layout-sm">
				<PageHeader
					title={<ProjectName repo={`${owner}/${name}`} project={identity} size={48} showTitle />}
					description={identity?.description}
					actions={
						<>
							<ProjectLinks project={identity} />
							<RefreshControl repo={`${owner}/${name}`} />
						</>
					}
				/>
				<TabWell>
					<SnapshotPending state={snap} />
				</TabWell>
				<RepoAgentStateCard owner={owner} name={name} />
				<RepoMetaCard owner={owner} name={name} />
			</div>
		);
	}

	if (!snap) {
		return (
			<div className="space-y-basalt-layout-sm">
				<PageHeader
					title={<ProjectName repo={`${owner}/${name}`} project={identity} size={48} showTitle />}
					description={identity?.description}
					actions={
						<>
							<ProjectLinks project={identity} />
							<RefreshControl repo={`${owner}/${name}`} />
						</>
					}
				/>
				<RepoDetailSkeleton label="加载仓库" />
			</div>
		);
	}

	const activeSnapshot =
		tab === "details"
			? snap
			: tab === "security"
				? security
				: tab === "traffic"
					? traffic
					: tab === "actions"
						? actions
						: tab === "releases"
							? releases
							: tab === "issues"
								? issues
								: tab === "prs"
									? pulls
									: tab === "languages"
										? languages
										: contributors;
	const current = activeSnapshot && !("missing" in activeSnapshot) ? activeSnapshot : null;
	const activity =
		(actions && !("missing" in actions)) || (releases && !("missing" in releases))
			? repoActivityBoard(
					{
						runs: actions && !("missing" in actions) ? actions.runs : [],
						releases: releases && !("missing" in releases) ? releases.releases : [],
					},
					snap.fetched_at,
				)
			: null;
	const days = factory
		? repoFactorySeries(factory.repo, factory.repo.observation?.window ?? factory.snap.window)
		: [];
	const flow30 = days.slice(-30).reduce(
		(n, d) => ({
			commits: n.commits + d.commits,
			merged: n.merged + d.prMerged,
			opened: n.opened + d.issueOpened,
			closed: n.closed + d.issueClosed,
		}),
		{ commits: 0, merged: 0, opened: 0, closed: 0 },
	);
	const truncated = tab !== "security" && current?.truncated;
	const disabledSecurityDescriptions =
		security && !("missing" in security)
			? [
					security.features?.dependabot?.reason_code === "alerts_disabled"
						? "仓库未开启 Dependabot 告警"
						: null,
					security.features?.code_scanning?.reason_code === "code_scanning_disabled"
						? "仓库未开启 Code scanning"
						: null,
				].filter((description): description is string => description !== null)
			: [];

	return (
		<div className="space-y-basalt-layout-sm" data-testid="repo-detail">
			<PageHeader
				title={<ProjectName repo={`${owner}/${name}`} project={identity} size={48} showTitle />}
				description={
					<>
						{identity?.description || snap.description || "仓库概览、开发动态与协作数据"}
						<DataTimeSource
							entries={current ? [{ label: "当前标签页", at: current.fetched_at }] : []}
						/>
					</>
				}
				actions={
					<>
						{truncated ? (
							<CandyBadge tone="amber" className="h-7">
								已截断
							</CandyBadge>
						) : null}
						<ProjectLinks project={identity} github={snap.url} />
						<RefreshControl repo={`${owner}/${name}`} />
					</>
				}
			/>
			<Tabs value={tab} onValueChange={(value) => setTab(value as DetailTab)} className="min-w-0">
				<ScrollArea
					orientation="horizontal"
					aria-label="仓库标签页"
					className="mb-basalt-layout-sm"
				>
					<TabsList className="w-max min-w-full flex-nowrap" aria-label="仓库详情">
						<TabsTrigger value="details" className="gap-1.5 whitespace-nowrap">
							<Box className="size-3.5" aria-hidden="true" />
							概览
						</TabsTrigger>
						<TabsTrigger value="factory" className="gap-1.5 whitespace-nowrap">
							<Factory className="size-3.5" aria-hidden="true" />
							工厂
						</TabsTrigger>
						<TabsTrigger value="security" className="gap-1.5 whitespace-nowrap">
							<ShieldAlert className="size-3.5" aria-hidden="true" />
							安全
						</TabsTrigger>
						<TabsTrigger value="actions" className="gap-1.5 whitespace-nowrap">
							<Play className="size-3.5" aria-hidden="true" />
							Actions
						</TabsTrigger>
						<TabsTrigger value="prs" className="gap-1.5 whitespace-nowrap">
							<GitPullRequest className="size-3.5" aria-hidden="true" />
							PRs
						</TabsTrigger>
						<TabsTrigger value="issues" className="gap-1.5 whitespace-nowrap">
							<CircleDot className="size-3.5" aria-hidden="true" />
							Issues
						</TabsTrigger>
						<TabsTrigger value="releases" className="gap-1.5 whitespace-nowrap">
							<Tag className="size-3.5" aria-hidden="true" />
							发布
						</TabsTrigger>
						<TabsTrigger value="traffic" className="gap-1.5 whitespace-nowrap">
							<Eye className="size-3.5" aria-hidden="true" />
							流量
						</TabsTrigger>
						<TabsTrigger value="languages" className="gap-1.5 whitespace-nowrap">
							<Code2 className="size-3.5" aria-hidden="true" />
							语言
						</TabsTrigger>
						<TabsTrigger value="contributors" className="gap-1.5 whitespace-nowrap">
							<Users className="size-3.5" aria-hidden="true" />
							贡献者
						</TabsTrigger>
					</TabsList>
				</ScrollArea>
				<TabsContent value="factory">
					{tab === "factory" ? (
						<RepoFactoryTab
							repo={`${owner}/${name}`}
							days={days.map((point) => point.x)}
							stream={stream}
							onStream={setStream}
						/>
					) : null}
				</TabsContent>
				<TabsContent value="details">
					{snap ? (
						<div className="flex flex-col gap-4">
							<div className="grid gap-basalt-layout xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
								{days.length ? (
									<ChartBrick title={`${days.length} 天活动`}>
										<DataTimeSource
											entries={[
												{
													label: "活动统计",
													freshness: factoryFreshness(factory ? [factory.repo] : []),
												},
											]}
										/>
										<p className="giraffe-stat-inline mb-2">
											<span>
												30 天提交 <strong>{formatCount(flow30.commits)}</strong>
											</span>
											<span>
												合并 PR <strong>{formatCount(flow30.merged)}</strong>
											</span>
											<span>
												Issue 新开 / 关闭 <strong>{formatCount(flow30.opened)}</strong>/
												<strong>{formatCount(flow30.closed)}</strong>
											</span>
										</p>
										<RepoActivityChart days={days} />
									</ChartBrick>
								) : factory ? (
									<ChartBrick title="仓库日统计">
										<ChartEmpty label="来源时区不一致或日期不可用，暂不合并展示日统计。" />
									</ChartBrick>
								) : null}
								{activity?.releases.timeline.length ? (
									<ChartBrick title="版本节奏" description="空心点为预发布。">
										<DataTimeSource
											entries={[
												{
													label: "版本发布",
													at: releases && !("missing" in releases) ? releases.fetched_at : null,
												},
											]}
										/>
										{activity ? <ReleaseTimeline releases={activity.releases} /> : null}
									</ChartBrick>
								) : null}
							</div>
							<KpiRow>
								<Kpi icon={Star} label="Stars" value={formatCount(snap.stargazer_count)} />
								<Kpi icon={GitFork} label="Forks" value={formatCount(snap.fork_count)} />
								<Kpi
									icon={CircleDot}
									label="Open Issues"
									value={formatCount(snap.open_issue_count)}
									{...(days.length
										? { subtitle: `30 天 新开 ${flow30.opened} · 关闭 ${flow30.closed}` }
										: {})}
								/>
								<Kpi
									icon={Play}
									label="CI 成功率"
									value={activity?.ci.rate == null ? "—" : `${Math.round(activity.ci.rate * 100)}%`}
									subtitle={
										activity
											? `最近 ${activity.ci.success + activity.ci.failure} 次判定 · 中位 ${activity.ci.medianMinutes === null ? "—" : `${activity.ci.medianMinutes.toFixed(1)} 分钟`}`
											: "读取中"
									}
								/>
								<Kpi
									icon={Tag}
									label="版本"
									value={formatCount(activity?.releases.published ?? 0)}
									subtitle={
										activity?.releases.cadenceDays == null
											? "发布间隔 —"
											: `发布间隔中位 ${activity.releases.cadenceDays} 天`
									}
								/>
							</KpiRow>
							<div className="grid gap-basalt-layout xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
								<div className="flex min-w-0 flex-col gap-basalt-layout">
									<RepoCurrentActivity repository={`${owner}/${name}`} compact />
								</div>
								<div className="flex min-w-0 flex-col gap-basalt-layout">
									<SectionRule title="概览">
										<LayerCard padding="md">
											<DescriptionList columns={2}>
												<DescriptionList.Item term="默认分支">
													<Code>{snap.default_branch}</Code>
												</DescriptionList.Item>
												<DescriptionList.Item term="许可证">
													{snap.license ?? "—"}
												</DescriptionList.Item>
												<DescriptionList.Item term="最近推送">
													<span className="tabular-nums">{formatDate(snap.pushed_at)}</span>
												</DescriptionList.Item>
												<DescriptionList.Item term="归档">
													{snap.is_archived ? (
														<CandyBadge tone="orange">已归档</CandyBadge>
													) : (
														<CandyBadge tone="green">活跃</CandyBadge>
													)}
												</DescriptionList.Item>
												<DescriptionList.Item term="GitHub">
													<Link href={snap.url} target="_blank" rel="noreferrer">
														打开仓库
													</Link>
												</DescriptionList.Item>
											</DescriptionList>
										</LayerCard>
									</SectionRule>
									<RepoAgentStateCard owner={owner} name={name} />
									<RepoMetaCard owner={owner} name={name} />
								</div>
							</div>
						</div>
					) : null}
				</TabsContent>
				<TabsContent value="actions">
					{actions && "missing" in actions ? (
						<TabWell>
							<SnapshotPending />
						</TabWell>
					) : actions && actions.runs.length === 0 ? (
						<TabWell>
							<EmptyState
								icon={<Play />}
								title="还没有工作流记录"
								description="GitHub Actions 的运行状态与结果会显示在这里。"
								action={
									<Button asChild size="sm" variant="secondary">
										<Link href={`${snap.url}/actions`} target="_blank" rel="noreferrer">
											<ExternalLink className="size-3.5" aria-hidden="true" />
											打开 GitHub Actions
										</Link>
									</Button>
								}
							/>
						</TabWell>
					) : actions ? (
						<div className="flex flex-col gap-4">
							{activity ? (
								<ChartBrick
									title="工作流结果"
									description="最近 100 次运行；成功率仅计成功与失败。"
								>
									<p className="giraffe-stat-inline mb-2">
										<span>
											成功 <strong>{formatCount(activity.ci.success)}</strong>
										</span>
										<span>
											失败 <strong>{formatCount(activity.ci.failure)}</strong>
										</span>
										<span>
											取消 / 跳过 <strong>{formatCount(activity.ci.other)}</strong>
										</span>
										<span>
											成功率{" "}
											<strong>
												{activity.ci.rate === null ? "—" : `${Math.round(activity.ci.rate * 100)}%`}
											</strong>
										</span>
										<span>
											耗时中位{" "}
											<strong>
												{activity.ci.medianMinutes === null
													? "—"
													: `${activity.ci.medianMinutes.toFixed(1)} 分钟`}
											</strong>
										</span>
									</p>
									<RunOutcomeChart ci={activity.ci} />
								</ChartBrick>
							) : null}
							<TabWell flush>
								<Table className="giraffe-data-table min-w-[680px]">
									<TableHeader>
										<TableRow>
											<TableHead data-grow>工作流</TableHead>
											<TableHead>结果</TableHead>
											<TableHead className={NUM_HEAD}>更新</TableHead>
										</TableRow>
									</TableHeader>
									<TableBody>
										{actions.runs.map((run) => (
											<TableRow key={run.id}>
												<TableCell>
													<Link
														href={run.html_url}
														target="_blank"
														rel="noreferrer"
														className="font-medium text-basalt-foreground hover:text-basalt-primary"
													>
														{run.name}
													</Link>
													<div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-basalt-muted-foreground">
														<CandyBadge tone="indigo">{run.event}</CandyBadge>
														<Code>{run.head_branch ?? "—"}</Code>
													</div>
												</TableCell>
												<TableCell>
													<div className="flex flex-wrap items-center gap-1.5">
														<CandyBadge tone={conclusionBadgeVariant(run.conclusion)}>
															{formatConclusion(run.conclusion)}
														</CandyBadge>
														{run.status !== "completed" ? (
															<CandyBadge tone="gray">{formatRunStatus(run.status)}</CandyBadge>
														) : null}
													</div>
												</TableCell>
												<TableCell className={DATE_CELL}>
													<RelativeTime value={run.updated_at} />
												</TableCell>
											</TableRow>
										))}
									</TableBody>
								</Table>
							</TabWell>
						</div>
					) : (
						<TableSkeleton label="加载 Actions" columns={6} rows={6} />
					)}
				</TabsContent>
				<TabsContent value="releases">
					{releases && "missing" in releases ? (
						<TabWell>
							<SnapshotPending />
						</TabWell>
					) : releases && releases.releases.length === 0 ? (
						<TabWell>
							<EmptyState
								icon={<Tag />}
								title="还没有发布版本"
								description="仓库发布版本后，这里会显示标签与发布时间。"
								action={
									<Button asChild size="sm" variant="secondary">
										<Link href={`${snap.url}/releases`} target="_blank" rel="noreferrer">
											<ExternalLink className="size-3.5" aria-hidden="true" />
											查看 GitHub Releases
										</Link>
									</Button>
								}
							/>
						</TabWell>
					) : releases ? (
						<div className="flex flex-col gap-4">
							{activity?.releases.timeline.length ? (
								<ChartBrick title="版本节奏" description="空心点为预发布。">
									<p className="giraffe-stat-inline mb-1">
										<span>
											已发布 <strong>{formatCount(activity.releases.published)}</strong>
										</span>
										<span>
											预发布 <strong>{formatCount(activity.releases.prerelease)}</strong>
										</span>
										<span>
											草稿 <strong>{formatCount(activity.releases.draft)}</strong>
										</span>
										<span>
											间隔中位{" "}
											<strong>
												{activity.releases.cadenceDays === null
													? "—"
													: `${activity.releases.cadenceDays} 天`}
											</strong>
										</span>
									</p>
									{activity ? <ReleaseTimeline releases={activity.releases} /> : null}
								</ChartBrick>
							) : null}
							<TabWell flush>
								<Table className="giraffe-data-table min-w-[680px]">
									<TableHeader>
										<TableRow>
											<TableHead data-grow>版本</TableHead>
											<TableHead className={NUM_HEAD}>发布时间</TableHead>
										</TableRow>
									</TableHeader>
									<TableBody>
										{releases.releases.map((row) => (
											<TableRow key={row.id}>
												<TableCell>
													<div className="flex flex-wrap items-center gap-2">
														<Link
															href={row.html_url}
															target="_blank"
															rel="noreferrer"
															className="font-medium text-basalt-foreground hover:text-basalt-primary"
														>
															{row.tag_name}
														</Link>
														{row.prerelease ? <CandyBadge tone="amber">预发布</CandyBadge> : null}
													</div>
												</TableCell>
												<TableCell className={DATE_CELL}>
													<RelativeTime value={row.published_at} />
												</TableCell>
											</TableRow>
										))}
									</TableBody>
								</Table>
							</TabWell>
						</div>
					) : (
						<TableSkeleton label="加载 Release" columns={3} rows={6} />
					)}
				</TabsContent>
				<TabsContent value="security">
					{security && "missing" in security ? (
						<TabWell>
							<EmptyState
								icon={<ShieldAlert />}
								title="暂无告警数据"
								description="尚未保存该仓库的安全告警快照。"
								action={
									<Button asChild size="sm" variant="secondary">
										<Link href={`${snap.url}/settings/security`} target="_blank" rel="noreferrer">
											<ExternalLink className="size-3.5" aria-hidden="true" />
											打开 GitHub 安全设置
										</Link>
									</Button>
								}
							/>
						</TabWell>
					) : security ? (
						<div className="flex flex-col gap-basalt-layout">
							{disabledSecurityDescriptions.length > 0 ? (
								<TabWell>
									<EmptyState
										className="[--giraffe-empty-min-height:16rem]"
										icon={<ShieldCheck />}
										title="仓库安全功能未开启"
										description={disabledSecurityDescriptions.join("。")}
										action={
											<Button asChild size="sm" variant="secondary">
												<Link
													href={`${snap.url}/settings/security`}
													target="_blank"
													rel="noreferrer"
												>
													<ExternalLink className="size-3.5" aria-hidden="true" />去 GitHub 设置
												</Link>
											</Button>
										}
									/>
								</TabWell>
							) : null}
							<KpiRow>
								<Kpi icon={Bug} label="Dependabot" {...securityKpi(security, "dependabot")} />
								<Kpi
									icon={ShieldAlert}
									label="Code scanning"
									{...securityKpi(security, "code_scanning")}
								/>
							</KpiRow>
						</div>
					) : null}
				</TabsContent>
				<TabsContent value="issues">
					{issues && "missing" in issues ? (
						<TabWell>
							<SnapshotPending />
						</TabWell>
					) : issues && issues.issues.length === 0 ? (
						<TabWell>
							<EmptyState
								icon={<CircleDot />}
								title="没有 Issue"
								description="该仓库当前没有可显示的 Issue 快照。"
								action={
									<Button asChild size="sm" variant="secondary">
										<Link href={`${snap.url}/issues`} target="_blank" rel="noreferrer">
											<ExternalLink className="size-3.5" aria-hidden="true" />
											查看 GitHub Issues
										</Link>
									</Button>
								}
							/>
						</TabWell>
					) : issues ? (
						<TabWell flush>
							<Table className="giraffe-data-table min-w-[680px]">
								<TableHeader>
									<TableRow>
										<TableHead data-grow>标题</TableHead>
										<TableHead>标签</TableHead>
										<TableHead>作者</TableHead>
										<TableHead className={NUM_HEAD}>更新</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{issues.issues.map((row) => (
										<TableRow key={`${row.name_with_owner}#${row.number}`}>
											<TableCell>
												<Link
													href={row.url}
													target="_blank"
													rel="noreferrer"
													className="font-medium text-basalt-foreground giraffe-wrap [overflow-wrap:anywhere] hover:text-basalt-primary"
												>
													{row.title}
												</Link>
												<p className="mt-1 text-xs tabular-nums text-basalt-muted-foreground">
													#{row.number}
													{row.comments_count > 0
														? ` · ${formatCount(row.comments_count)} 评论`
														: ""}
												</p>
											</TableCell>
											<TableCell>
												<LabelChips labels={row.labels} />
											</TableCell>
											<TableCell>
												<PersonCell login={row.author_login} />
											</TableCell>
											<TableCell className={DATE_CELL}>
												<RelativeTime value={row.updated_at} />
											</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						</TabWell>
					) : (
						<TableSkeleton label="加载 Issues" columns={4} rows={6} />
					)}
				</TabsContent>
				<TabsContent value="prs">
					{pulls && "missing" in pulls ? (
						<TabWell>
							<SnapshotPending />
						</TabWell>
					) : pulls && pulls.pull_requests.length === 0 ? (
						<TabWell>
							<EmptyState
								icon={<GitPullRequest />}
								title="没有 Pull Request"
								description="该仓库当前没有可显示的 Pull Request 快照。"
								action={
									<Button asChild size="sm" variant="secondary">
										<Link href={`${snap.url}/pulls`} target="_blank" rel="noreferrer">
											<ExternalLink className="size-3.5" aria-hidden="true" />
											查看 GitHub Pull Requests
										</Link>
									</Button>
								}
							/>
						</TabWell>
					) : pulls ? (
						<TabWell flush>
							<Table className="giraffe-data-table min-w-[680px]">
								<TableHeader>
									<TableRow>
										<TableHead data-grow>标题</TableHead>
										<TableHead>作者</TableHead>
										<TableHead>状态</TableHead>
										<TableHead className={NUM_HEAD}>变更</TableHead>
										<TableHead className={NUM_HEAD}>更新</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{pulls.pull_requests.map((row) => {
										const churn = churnFilled(row.additions, row.deletions);
										return (
											<TableRow key={`${row.name_with_owner}#${row.number}`}>
												<TableCell>
													<Link
														href={row.url}
														target="_blank"
														rel="noreferrer"
														className="font-medium text-basalt-foreground giraffe-wrap [overflow-wrap:anywhere] hover:text-basalt-primary"
													>
														{row.title}
													</Link>
													<p className="mt-1 text-xs tabular-nums text-basalt-muted-foreground">
														#{row.number}
													</p>
												</TableCell>
												<TableCell>
													<PersonCell login={row.author_login} />
												</TableCell>
												<TableCell>
													<div className="flex flex-wrap gap-1">
														{row.is_draft ? <CandyBadge tone="purple">草稿</CandyBadge> : null}
														{row.review_decision ? (
															<CandyBadge tone={reviewBadgeVariant(row.review_decision)}>
																{formatReview(row.review_decision)}
															</CandyBadge>
														) : null}
														{!row.is_draft && !row.review_decision ? (
															<span className="text-basalt-muted-foreground">—</span>
														) : null}
													</div>
												</TableCell>
												<TableCell>
													<div className="flex items-center justify-end gap-2">
														<ChurnMeter
															adds={churn.adds}
															dels={churn.dels}
															label={`#${row.number} diff`}
														/>
														<span className={NUM_CELL}>
															<span className="text-basalt-primary">
																+{formatCount(row.additions)}
															</span>
															<span className="text-basalt-muted-foreground">/</span>
															<span className="text-basalt-danger">
																−{formatCount(row.deletions)}
															</span>
														</span>
													</div>
												</TableCell>
												<TableCell className={DATE_CELL}>
													<RelativeTime value={row.updated_at} />
												</TableCell>
											</TableRow>
										);
									})}
								</TableBody>
							</Table>
						</TabWell>
					) : (
						<TableSkeleton label="加载 Pull Requests" columns={7} rows={6} />
					)}
				</TabsContent>
				<TabsContent value="traffic">
					{traffic && "missing" in traffic ? (
						<TabWell>
							<SnapshotPending />
						</TabWell>
					) : traffic && trafficForbidden(traffic) ? (
						<TabWell>
							<EmptyState
								icon={<Eye />}
								title="无法查看流量"
								description="流量数据需要当前账号拥有此仓库的推送权限。"
								action={
									<Button asChild size="sm" variant="secondary">
										<Link href={snap.url} target="_blank" rel="noreferrer">
											<ExternalLink className="size-3.5" aria-hidden="true" />
											打开仓库
										</Link>
									</Button>
								}
							/>
						</TabWell>
					) : traffic ? (
						<div className="flex flex-col gap-4">
							<KpiRow>
								<Kpi icon={Eye} label="浏览" value={formatCount(traffic.views.count)} />
								<Kpi icon={Users} label="独立访客" value={formatCount(traffic.views.uniques)} />
								<Kpi icon={Download} label="克隆" value={formatCount(traffic.clones.count)} />
								<Kpi
									icon={FolderDown}
									label="独立克隆"
									value={formatCount(traffic.clones.uniques)}
								/>
							</KpiRow>
							<ChartRow>
								<ChartBrick title="浏览趋势" description="最近 14 天的仓库页面访问">
									{traffic.views.points.length > 0 ? (
										<AreaChart
											data={trafficPoints(traffic.views.points)}
											series={[{ key: "y", label: "浏览", color: chartColor(0) }]}
											ariaLabel="views"
											showAxes
											valueFormatter={formatCount}
											xValueFormatter={(value) => formatDate(String(value)).slice(5, 10)}
											summary={
												<span className="sr-only">
													{traffic.views.count} 次浏览，{traffic.views.uniques} 位独立访客
												</span>
											}
											className="h-56 w-full"
										/>
									) : (
										<ChartEmpty label="没有浏览数据" />
									)}
								</ChartBrick>
								<ChartBrick title="克隆趋势" description="最近 14 天的仓库克隆次数">
									{traffic.clones.points.length > 0 ? (
										<AreaChart
											data={trafficPoints(traffic.clones.points)}
											series={[{ key: "y", label: "克隆", color: chartColor(0) }]}
											ariaLabel="clones"
											showAxes
											valueFormatter={formatCount}
											xValueFormatter={(value) => formatDate(String(value)).slice(5, 10)}
											summary={
												<span className="sr-only">
													{traffic.clones.count} 次克隆，{traffic.clones.uniques} 位独立克隆用户
												</span>
											}
											className="h-56 w-full"
										/>
									) : (
										<ChartEmpty label="没有克隆数据" />
									)}
								</ChartBrick>
							</ChartRow>
						</div>
					) : (
						<DetailSkeleton label="加载 Traffic" />
					)}
				</TabsContent>
				<TabsContent value="languages">
					{languages && "missing" in languages ? (
						<TabWell>
							<SnapshotPending />
						</TabWell>
					) : languages && Object.keys(languages.languages).length === 0 ? (
						<TabWell>
							<EmptyState
								icon={<Code2 />}
								title="还没有语言统计"
								description="暂无语言快照。"
								action={
									<Button asChild size="sm" variant="secondary">
										<Link href={snap.url} target="_blank" rel="noreferrer">
											<ExternalLink className="size-3.5" aria-hidden="true" />
											打开仓库
										</Link>
									</Button>
								}
							/>
						</TabWell>
					) : languages ? (
						<ChartBrick title="语言分布" description="按仓库代码字节数统计">
							<DonutChart
								data={sortedLanguages(languages.languages)}
								series={Object.keys(languages.languages).map((name) => ({
									key: name,
									color: categoryColor(name),
								}))}
								ariaLabel="languages"
								className="h-56 w-full"
								showLegend
								valueFormatter={formatCount}
							/>
						</ChartBrick>
					) : (
						<ChartSkeleton label="加载语言" />
					)}
				</TabsContent>
				<TabsContent value="contributors">
					{contributors && "missing" in contributors ? (
						<TabWell>
							<SnapshotPending />
						</TabWell>
					) : contributors && contributors.contributors.length === 0 ? (
						<TabWell>
							<EmptyState
								icon={<Users />}
								title="还没有贡献记录"
								description="有提交记录的贡献者会显示在这里。"
								action={
									<Button asChild size="sm" variant="secondary">
										<Link href={`${snap.url}/graphs/contributors`} target="_blank" rel="noreferrer">
											<ExternalLink className="size-3.5" aria-hidden="true" />
											查看 GitHub 贡献者
										</Link>
									</Button>
								}
							/>
						</TabWell>
					) : contributors ? (
						<TabWell flush>
							<Table className="min-w-[280px]" aria-label="贡献者">
								<TableHeader>
									<TableRow>
										<TableHead>贡献者</TableHead>
										<TableHead className={NUM_HEAD}>提交次数</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{contributors.contributors.map((row) => (
										<TableRow key={row.login}>
											<TableCell>
												<div className="flex min-w-0 items-center gap-3">
													<UserChip
														login={row.login}
														avatarUrl={row.avatar_url}
														size="md"
														showLogin={false}
													/>
													<Link
														href={row.html_url}
														target="_blank"
														rel="noreferrer"
														className="font-medium text-basalt-foreground giraffe-wrap [overflow-wrap:anywhere] hover:text-basalt-primary"
													>
														{row.login}
													</Link>
												</div>
											</TableCell>
											<TableCell className={NUM_CELL}>{formatCount(row.contributions)}</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						</TabWell>
					) : (
						<PeopleSkeleton label="加载贡献者" />
					)}
				</TabsContent>
			</Tabs>
		</div>
	);
}
