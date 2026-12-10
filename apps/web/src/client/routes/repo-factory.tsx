import { Button, Link, SegmentControl } from "@nocoo/basalt";
import { LayerCard } from "@nocoo/basalt/components/layer-card";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@nocoo/basalt/components/table";
import { ArrowUpRight, SearchX } from "@nocoo/basalt/icons";
import { type ReactNode, useEffect, useState } from "react";
import type { FactoryCoverage, FactoryEvent, FactoryStreamName } from "../../lib/factory-types";
import { UserChip } from "../components/github-user";
import { CandyBadge } from "../components/layout/candy-badge";
import { INLINE_SEGMENT, TableScroll } from "../components/layout/collection-chrome";
import { EmptyState } from "../components/layout/empty-state";
import { TableSkeleton } from "../components/layout/page-skeleton";
import { useRefreshModel } from "../components/layout/refresh-provider";
import { SelectField } from "../components/layout/select-field";
import { LabelChips, PersonCell, RelativeTime } from "../components/layout/table-chrome";
import {
	DATE_CELL,
	formatConclusion,
	formatCount,
	formatDate,
	formatPreciseDate,
	formatReview,
	NUM_HEAD,
	reviewBadgeVariant,
} from "../lib/format";
import {
	coverageReasonLabel,
	factoryError,
	loadFactoryDetail,
	STATUS_LABELS,
	STREAM_LABELS,
} from "../viewmodels/factory";
import {
	checksStatus,
	issueReason,
	recordDefaultState,
	recordNumber,
	recordStateOptions,
	recordStatus,
	runDuration,
} from "../viewmodels/repo-factory";

const PAGE_SIZE = 30;
const SEVERITY_TONES = { critical: "red", high: "orange", medium: "amber", low: "gray" } as const;

type Column = {
	head: string;
	headClassName?: string;
	cell: (event: FactoryEvent) => ReactNode;
};

function TitleCell({ event, meta }: { event: FactoryEvent; meta?: string }) {
	return (
		<span className="flex flex-wrap items-baseline gap-x-2">
			<Link
				href={event.url}
				target="_blank"
				rel="noreferrer"
				className="font-medium text-basalt-foreground giraffe-wrap [overflow-wrap:anywhere] hover:text-basalt-primary"
			>
				{event.title || event.id}
			</Link>
			{meta ? (
				<span className="text-xs tabular-nums text-basalt-muted-foreground">{meta}</span>
			) : null}
		</span>
	);
}

function StatusChips({ event }: { event: FactoryEvent }) {
	const status = recordStatus(event.state);
	return (
		<span className="flex flex-wrap gap-1">
			<CandyBadge tone={status.tone}>{status.label}</CandyBadge>
			{event.draft ? <CandyBadge tone="purple">草稿</CandyBadge> : null}
			{event.dependency ? <CandyBadge tone="sky">依赖</CandyBadge> : null}
			{event.bot ? <CandyBadge tone="gray">机器人</CandyBadge> : null}
		</span>
	);
}

function ReviewCell({ event }: { event: FactoryEvent }) {
	const checks = checksStatus(event.checks?.state);
	return (
		<span className="flex flex-wrap gap-1">
			{event.review ? (
				<CandyBadge tone={reviewBadgeVariant(event.review)}>
					{formatReview(event.review)}
				</CandyBadge>
			) : null}
			{checks ? <CandyBadge tone={checks.tone}>{checks.label}</CandyBadge> : null}
			{!event.review && !checks ? <span className="text-basalt-muted-foreground">—</span> : null}
		</span>
	);
}

const timeCol = (
	head: string,
	pick: (event: FactoryEvent) => string | null | undefined,
): Column => ({
	head,
	headClassName: NUM_HEAD,
	cell: (event) => (
		<span className={DATE_CELL}>
			<RelativeTime value={pick(event)} />
		</span>
	),
});

const AUTHOR_COL: Column = { head: "作者", cell: (event) => <PersonCell login={event.author} /> };
const STATUS_COL: Column = { head: "状态", cell: (event) => <StatusChips event={event} /> };

function recordMeta(stream: FactoryStreamName, event: FactoryEvent): string {
	if (stream === "actions") return event.activityRun?.path ?? event.path ?? "";
	if (stream === "releases") return event.tag_name ?? "";
	if (stream === "dependencies") return [event.path, event.job].filter(Boolean).join(" · ");
	if (stream === "commits") return "";
	return `${recordNumber(event)}${stream === "prs" && event.base_ref ? ` · ${event.base_ref}` : ""}`;
}

const STREAM_COLUMNS: Record<FactoryStreamName, Column[]> = {
	prs: [
		STATUS_COL,
		{ head: "审查 / CI", cell: (event) => <ReviewCell event={event} /> },
		AUTHOR_COL,
		{
			head: "合并 / 更新",
			headClassName: NUM_HEAD,
			cell: (event) => {
				const [label, at] = event.mergedAt
					? ["合并", event.mergedAt]
					: event.closedAt
						? ["关闭", event.closedAt]
						: ["更新", event.updatedAt ?? event.at];
				return (
					<span className="inline-flex flex-wrap items-center gap-1 text-xs tabular-nums text-basalt-muted-foreground">
						<span>
							{label} {at ? formatDate(at) : "—"}
						</span>
						{event.mergedAt && event.merged_by ? (
							<UserChip login={event.merged_by} size="xs" className="max-w-36" />
						) : null}
					</span>
				);
			},
		},
	],
	issues: [
		STATUS_COL,
		{ head: "标签", cell: (event) => <LabelChips labels={event.labels ?? []} wrap={false} /> },
		AUTHOR_COL,
		timeCol("创建", (e) => e.createdAt),
		{
			head: "关闭",
			headClassName: NUM_HEAD,
			cell: (event) => (
				<span className="inline-flex flex-wrap items-center gap-1 text-xs text-basalt-muted-foreground">
					{event.closedAt ? (
						<>
							<span>{formatDate(event.closedAt)}</span>
							{event.closed_by ? (
								<UserChip login={event.closed_by} size="xs" className="max-w-36" />
							) : null}
						</>
					) : (
						issueReason(event.state_reason) || "—"
					)}
				</span>
			),
		},
	],
	actions: [
		{
			head: "结论",
			cell: (event) => (
				<CandyBadge
					tone={
						event.conclusion === "success"
							? "green"
							: event.conclusion === "failure"
								? "red"
								: "gray"
					}
				>
					{formatConclusion(event.conclusion ?? null)}
				</CandyBadge>
			),
		},
		{
			head: "分支",
			cell: (event) => (
				<span className="text-xs text-basalt-muted-foreground">
					{event.activityRun?.head_branch ?? "—"}
				</span>
			),
		},
		{ head: "触发者", cell: (event) => <PersonCell login={event.activityRun?.actor ?? null} /> },
		{
			head: "尝试",
			headClassName: NUM_HEAD,
			cell: (event) => <span className="text-xs">#{event.activityRun?.run_attempt ?? 1}</span>,
		},
		{
			head: "耗时",
			headClassName: NUM_HEAD,
			cell: (event) => <span className="text-xs">{runDuration(event)}</span>,
		},
		timeCol("时间", (e) => e.at),
	],
	releases: [STATUS_COL, AUTHOR_COL, timeCol("发布", (e) => e.at)],
	commits: [AUTHOR_COL, timeCol("提交时间", (e) => e.at)],
	alerts: [
		{
			head: "严重级别",
			cell: (event) => (
				<CandyBadge
					tone={
						(event.severity && SEVERITY_TONES[event.severity as keyof typeof SEVERITY_TONES]) ||
						"gray"
					}
				>
					{event.severity ?? "—"}
				</CandyBadge>
			),
		},
		STATUS_COL,
		timeCol("时间", (e) => e.at),
	],
	dependencies: [
		{
			head: "版本",
			cell: (event) => (
				<span className="font-mono text-xs text-basalt-muted-foreground">
					{event.version ? event.version.slice(0, 12) : "—"}
				</span>
			),
		},
		{
			head: "",
			headClassName: NUM_HEAD,
			cell: (event) => (
				<Link href={event.url} target="_blank" rel="noreferrer" title="打开引用文件">
					<ArrowUpRight className="size-3.5" />
				</Link>
			),
		},
	],
};

function columns(stream: FactoryStreamName): Column[] {
	return [
		{ head: "记录", cell: (event) => <TitleCell event={event} meta={recordMeta(stream, event)} /> },
		...STREAM_COLUMNS[stream],
	];
}

export function RepoFactoryTab({
	repo,
	days,
	stream,
	onStream,
}: {
	repo: string;
	days: string[];
	stream: FactoryStreamName;
	onStream: (stream: FactoryStreamName) => void;
}) {
	const [prevStream, setPrevStream] = useState(stream);
	const [page, setPage] = useState(1);
	const [state, setState] = useState(() => recordDefaultState(stream));
	const [day, setDay] = useState("");
	if (prevStream !== stream) {
		setPrevStream(stream);
		setPage(1);
		setState(recordDefaultState(stream));
	}
	const [result, setResult] = useState<{
		items: FactoryEvent[];
		coverage: FactoryCoverage | null;
		total: number;
		loading: boolean;
		error: string;
	}>({ items: [], coverage: null, total: 0, loading: true, error: "" });
	const refreshModel = useRefreshModel();

	useEffect(() => {
		let cancelled = false;
		let version = 0;
		setResult((old) => ({ ...old, loading: true, error: "" }));
		function read() {
			const request = ++version;
			void loadFactoryDetail(repo, stream, page, state, day, "all")
				.then((detail) => {
					if (cancelled || request !== version) return;
					if (!detail) {
						setResult((old) => ({ ...old, loading: false, error: "账号已切换，请重新加载页面。" }));
					} else {
						setResult({
							items: detail.items,
							coverage: detail.coverage,
							total: detail.total,
							loading: false,
							error: "",
						});
					}
				})
				.catch((cause: unknown) => {
					if (cancelled || request !== version) return;
					setResult((old) => ({ ...old, loading: false, error: factoryError(cause) }));
				});
		}
		read();
		const unsubscribe = refreshModel?.subscribeData(read);
		return () => {
			cancelled = true;
			unsubscribe?.();
		};
	}, [repo, stream, page, state, day, refreshModel]);

	const { items, coverage, total, loading, error } = result;
	const stateOptions = recordStateOptions(stream);
	const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
	const headers = columns(stream);

	return (
		<div className="flex flex-col gap-3">
			<div className="factory-toolbar">
				<SegmentControl
					legend="记录类型"
					className={INLINE_SEGMENT}
					value={stream}
					onValueChange={(value) => onStream(value as FactoryStreamName)}
					options={(Object.keys(STREAM_LABELS) as FactoryStreamName[]).map((value) => ({
						value,
						label: STREAM_LABELS[value],
					}))}
				/>
				{stateOptions.length > 1 ? (
					<SelectField
						label="状态"
						value={state}
						onValueChange={(value) => {
							setState(value);
							setPage(1);
						}}
						options={stateOptions}
					/>
				) : null}
				{days.length ? (
					<SelectField
						label="记录日期（本地）"
						value={day}
						onValueChange={(value) => {
							setDay(value);
							setPage(1);
						}}
						options={[
							{ value: "", label: "全部日期" },
							...days.map((date) => ({ value: date, label: date })),
						]}
					/>
				) : null}
			</div>
			{loading || error ? null : (
				<div className="factory-provenance">
					{coverage ? (
						<span>
							覆盖 <strong>{STATUS_LABELS[coverage.status]}</strong>
						</span>
					) : null}
					<span>{formatCount(total)} 条观察记录</span>
					<span>
						第 {page}/{pages} 页
					</span>
					{coverage?.fetchedAt ? <span>获取于 {formatPreciseDate(coverage.fetchedAt)}</span> : null}
					{coverage?.source ? (
						<span className="max-w-[34rem] truncate" title={coverage.source}>
							来源 {coverage.source}
						</span>
					) : null}
				</div>
			)}
			{!loading && coverage?.reason ? (
				<p className="factory-notice">{coverageReasonLabel(coverage.reason)}</p>
			) : null}
			<LayerCard>
				<LayerCard.Body className="p-0">
					{error ? (
						<p role="alert" className="px-4 py-6 text-sm">
							{error}
						</p>
					) : loading ? (
						<TableSkeleton label="加载工厂记录" columns={headers.length} rows={6} />
					) : items.length === 0 ? (
						<EmptyState
							icon={<SearchX />}
							title="没有符合筛选的记录"
							{...(coverage?.status === "complete" ? {} : { description: "采集覆盖不完整。" })}
							action={
								<Button
									size="sm"
									variant="secondary"
									onClick={() => {
										setState(recordDefaultState(stream));
										setDay("");
										setPage(1);
									}}
								>
									清除筛选
								</Button>
							}
						/>
					) : (
						<TableScroll label={`${repo} 工厂记录`}>
							<Table className="giraffe-data-table factory-record-table min-w-[760px]">
								<TableHeader>
									<TableRow>
										{headers.map((column) => (
											<TableHead
												key={column.head || "link"}
												{...(column.head === "记录" ? { "data-grow": true } : {})}
												{...(column.headClassName ? { className: column.headClassName } : {})}
											>
												{column.head}
											</TableHead>
										))}
									</TableRow>
								</TableHeader>
								<TableBody>
									{items.map((event) => (
										<TableRow key={event.id}>
											{headers.map((column) => (
												<TableCell key={`${event.id}:${column.head || "link"}`}>
													{column.cell(event)}
												</TableCell>
											))}
										</TableRow>
									))}
								</TableBody>
							</Table>
						</TableScroll>
					)}
				</LayerCard.Body>
			</LayerCard>
			{pages > 1 ? (
				<div className="flex items-center justify-end gap-2 text-xs text-basalt-muted-foreground">
					<span>
						第 {page}/{pages} 页 · 每页 {PAGE_SIZE} 条
					</span>
					<Button
						size="sm"
						variant="secondary"
						disabled={page <= 1}
						onClick={() => setPage(page - 1)}
					>
						上一页
					</Button>
					<Button
						size="sm"
						variant="secondary"
						disabled={page >= pages}
						onClick={() => setPage(page + 1)}
					>
						下一页
					</Button>
				</div>
			) : null}
		</div>
	);
}
