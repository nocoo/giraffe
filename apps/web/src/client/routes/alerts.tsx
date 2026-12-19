import { Button, Link } from "@nocoo/basalt";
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
import { Bug, ShieldAlert } from "@nocoo/basalt/icons";
import { useMemo } from "react";
import { CandyBadge } from "../components/layout/candy-badge";
import { ResultCount, TableScroll } from "../components/layout/collection-chrome";
import { DataTimeSource } from "../components/layout/data-time";
import { EmptyState } from "../components/layout/empty-state";
import { IconLabel } from "../components/layout/icon-label";
import { Kpi, KpiRow } from "../components/layout/kpi";
import { ActiveFilters, Breakdown, OverviewCard } from "../components/layout/overview-cards";
import { ListPageSkeleton } from "../components/layout/page-skeleton";
import { ProjectLink } from "../components/layout/project-identity";
import { ShareBar } from "../components/layout/rank-bars";
import { RepositoryScopeFilter } from "../components/layout/repository-scope";
import { SnapshotPage, useFilterPicks, useSnapshotState } from "../components/layout/snapshot-page";
import { RecordTitleCell } from "../components/layout/table-chrome";
import { severityBadgeVariant, sourceBadgeVariant } from "../lib/format";
import { PAGE_DESCRIPTIONS } from "../lib/navigation";
import { loadAlerts, securityKpi } from "../viewmodels/alerts";
import { alertsBoard, SEVERITIES } from "../viewmodels/boards";
import { shortRepo } from "../viewmodels/overview";

const NO_FILTERS = { severity: "", repo: "", source: "" };
const SEVERITY_LABELS: Record<string, string> = {
	critical: "严重",
	high: "高",
	medium: "中",
	low: "低",
	other: "其他",
};
const SEVERITY_COLORS: Record<string, string> = {
	critical: "hsl(var(--basalt-accent-8))",
	high: "color-mix(in srgb,hsl(var(--basalt-accent-8)) 55%,var(--color-giraffe-yellow))",
	medium: "var(--color-giraffe-yellow)",
	low: "color-mix(in srgb,var(--color-giraffe-yellow) 40%,var(--color-basalt-border))",
	other: "var(--color-basalt-muted-foreground)",
};

export function AlertsPage() {
	const [snap] = useSnapshotState(loadAlerts);
	const { picked, pick, clear } = useFilterPicks(NO_FILTERS);
	const unavailable =
		snap &&
		!("missing" in snap) &&
		!snap.features &&
		(snap.unavailable || snap.truncated) &&
		!snap.items.length;
	const state = useMemo(
		() => (unavailable ? { missing: true as const } : snap),
		[unavailable, snap],
	);
	const board = useMemo(
		() => (state && !("missing" in state) ? alertsBoard(state.items, picked) : null),
		[state, picked],
	);
	return (
		<SnapshotPage
			title="安全告警"
			description={PAGE_DESCRIPTIONS["/alerts"]}
			state={state}
			skeleton={<ListPageSkeleton label="加载告警" cards={["rank", "rank", "rank"]} columns={3} />}
			missingScopeEmpty
			missingActions={
				<>
					{snap && !("missing" in snap) ? (
						<DataTimeSource
							entries={[{ label: "安全告警", at: snap.fetched_at, freshness: snap.freshness }]}
						/>
					) : null}
					<RepositoryScopeFilter />
				</>
			}
			missingBody={
				<EmptyState
					icon={<ShieldAlert />}
					title="暂无告警数据"
					description="当前账号尚未保存安全告警，或代码安全功能未对仓库启用。"
					action={
						<Button size="sm" variant="secondary" asChild>
							<Link href="/settings">查看账号与权限</Link>
						</Button>
					}
				/>
			}
			actions={(data) => (
				<>
					<DataTimeSource
						entries={[{ label: "安全告警", at: data.fetched_at, freshness: data.freshness }]}
					/>
					<RepositoryScopeFilter />
				</>
			)}
			scopeCount={(data) => data.freshness?.total ?? data.items.length}
		>
			{(data) => {
				if (!board) return null;
				const items = board.rows;
				const all = data.items;
				return (
					<>
						<KpiRow>
							<Kpi icon={Bug} label="Dependabot" {...securityKpi(data, "dependabot")} />
							<Kpi
								icon={ShieldAlert}
								label="Code scanning"
								{...securityKpi(data, "code_scanning")}
							/>
						</KpiRow>
						{all.length ? (
							<>
								<div className="giraffe-overview">
									<OverviewCard title="严重程度">
										<ShareBar
											label="告警严重程度"
											legend={false}
											parts={board.severity.map((sv) => ({
												key: sv.key,
												label: SEVERITY_LABELS[sv.key] ?? sv.key,
												value: sv.value,
												color: SEVERITY_COLORS[sv.key] ?? "var(--color-basalt-border)",
											}))}
										/>
										<div className="mt-4">
											<Breakdown
												rows={SEVERITIES.map((k) => ({
													name: k,
													value: board.severity.find((sv) => sv.key === k)?.value ?? 0,
													color: SEVERITY_COLORS[k] ?? "var(--color-basalt-border)",
												}))}
												max={Math.max(1, ...board.severity.map((sv) => sv.value))}
												label="告警按严重程度"
												active={picked.severity}
												onSelect={pick("severity")}
												format={(k) => SEVERITY_LABELS[k] ?? k}
											/>
										</div>
									</OverviewCard>
									<OverviewCard title="按仓库">
										<Breakdown
											rows={board.repos.rows}
											max={board.repos.max}
											label="告警按仓库"
											active={picked.repo}
											onSelect={pick("repo")}
											format={shortRepo}
											color="hsl(var(--basalt-accent-8))"
										/>
									</OverviewCard>
									<OverviewCard title="按来源">
										<Breakdown
											rows={board.sources.rows}
											max={board.sources.max}
											label="告警按来源"
											active={picked.source}
											onSelect={pick("source")}
										/>
									</OverviewCard>
								</div>
								<ActiveFilters
									filters={picked}
									labels={{ severity: "级别", repo: "仓库", source: "来源" }}
									format={{ severity: (k) => SEVERITY_LABELS[k] ?? k, repo: shortRepo }}
									onClear={clear}
								/>
							</>
						) : null}
						<SectionRule
							title={<IconLabel icon={ShieldAlert}>待处理告警</IconLabel>}
							actions={<ResultCount count={items.length} total={all.length} />}
						>
							<LayerCard>
								<LayerCard.Body {...(items.length === 0 ? {} : { className: "p-0" })}>
									{items.length === 0 ? (
										<EmptyState
											icon={<ShieldAlert />}
											title={all.length ? "没有符合筛选的告警" : "暂无告警数据"}
											description={
												all.length
													? "调整筛选条件或清除筛选，查看当前保存的告警。"
													: "当前范围没有已保存的安全告警。"
											}
											action={
												all.length ? (
													<Button variant="secondary" size="sm" onClick={() => clear()}>
														清除筛选
													</Button>
												) : undefined
											}
										/>
									) : (
										<TableScroll label="安全告警列表">
											<Table className="giraffe-data-table min-w-[680px]" data-testid="alert-list">
												<TableHeader>
													<TableRow>
														<TableHead data-grow>告警 / 仓库</TableHead>
														<TableHead>来源</TableHead>
														<TableHead>级别</TableHead>
													</TableRow>
												</TableHeader>
												<TableBody>
													{items.map((row) => (
														<TableRow key={`${row.name_with_owner}:${row.url}`}>
															<TableCell className="w-[60%] min-w-64">
																<RecordTitleCell
																	icon={row.source === "dependabot" ? Bug : ShieldAlert}
																	href={row.url}
																	title={row.summary}
																	meta={
																		<ProjectLink
																			repo={row.name_with_owner}
																			className="text-xs font-normal text-basalt-muted-foreground"
																		/>
																	}
																/>
															</TableCell>
															<TableCell>
																<CandyBadge
																	tone={sourceBadgeVariant(row.source)}
																	icon={row.source === "dependabot" ? Bug : ShieldAlert}
																>
																	{row.source}
																</CandyBadge>
															</TableCell>
															<TableCell>
																<CandyBadge tone={severityBadgeVariant(row.severity)}>
																	{row.severity}
																</CandyBadge>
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
