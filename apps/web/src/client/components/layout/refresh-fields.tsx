import { Checkbox, Input } from "@nocoo/basalt";
import { Progress } from "@nocoo/basalt/components/progress";
import {
	REFRESH_DIMENSIONS,
	type RefreshParams,
	type RefreshRun,
} from "../../../lib/refresh-types";
import { REFRESH_LABELS, refreshProgressOf, refreshTimezone } from "../../viewmodels/refresh";

const STATUS_TONE: Record<RefreshRun["status"], "green" | "amber" | "red" | "gray" | "blue"> = {
	completed: "green",
	partial: "amber",
	failed: "red",
	cancelled: "gray",
	queued: "blue",
	running: "blue",
};

export const refreshStatusTone = (status: RefreshRun["status"]) => STATUS_TONE[status];

const SEGMENT_CLASS = {
	complete: "bg-basalt-primary",
	partial: "bg-basalt-warning",
	unknown: "bg-basalt-muted-foreground/40",
	pending: "bg-basalt-border",
	skipped: "bg-basalt-muted-foreground/25",
} as const;

export function RefreshProgressBar({
	run,
	label,
	includeUnknown = false,
}: {
	run: RefreshRun;
	label: string;
	includeUnknown?: boolean;
}) {
	const progress = refreshProgressOf(run);
	const keys = includeUnknown
		? (["complete", "partial", "unknown", "pending", "skipped"] as const)
		: (["complete", "partial", "pending", "skipped"] as const);
	const multiSegment = progress.partial > 0 || (includeUnknown && progress.unknown > 0);
	if (!multiSegment) {
		return (
			<div className="min-w-0 flex-1">
				<Progress
					value={progress.processed}
					max={progress.total}
					tone={run.status === "failed" ? "danger" : "default"}
					aria-label={label}
				/>
			</div>
		);
	}
	return (
		<div className="min-w-0 flex-1">
			<Progress
				className="sr-only"
				max={progress.total}
				value={progress.processed}
				aria-label={label}
			/>
			<div
				className="flex h-2 w-full overflow-hidden rounded-basalt-full bg-basalt-well shadow-basalt-well"
				aria-hidden="true"
			>
				{keys.map((key) => (
					<span
						key={key}
						data-status={key}
						className={`h-full transition-[width] duration-300 ${SEGMENT_CLASS[key]}`}
						style={{ width: `${(progress[key] / progress.total) * 100}%` }}
					/>
				))}
			</div>
		</div>
	);
}

export function RefreshParamFields({
	idPrefix,
	params,
	onChange,
	timezoneLabel,
	showRepo = false,
	compact = false,
}: {
	idPrefix: string;
	params: RefreshParams;
	onChange: (next: RefreshParams) => void;
	timezoneLabel: string;
	showRepo?: boolean;
	compact?: boolean;
}) {
	const fieldClass = compact
		? "flex flex-col gap-1 text-xs text-basalt-muted-foreground"
		: "flex flex-col gap-2 text-xs text-basalt-muted-foreground";
	return (
		<div
			className={
				compact ? "space-y-3" : "grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
			}
		>
			{showRepo ? (
				<label className={`${fieldClass} sm:col-span-2 lg:col-span-3`} htmlFor={`${idPrefix}-repo`}>
					指定仓库（可选）
					<Input
						id={`${idPrefix}-repo`}
						aria-label="指定仓库 owner/name"
						placeholder="owner/name；留空刷新默认范围"
						value={params.repo ?? ""}
						onChange={(event) => {
							const { repo: _repo, ...rest } = params;
							const value = event.target.value.trim();
							onChange(value ? { ...rest, repo: value } : rest);
						}}
					/>
				</label>
			) : null}
			<div className={compact ? "grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2" : "contents"}>
				<label className={fieldClass} htmlFor={`${idPrefix}-since`}>
					开始日期
					<Input
						id={`${idPrefix}-since`}
						type="date"
						aria-label="开始日期"
						value={params.since}
						onChange={(event) => onChange({ ...params, since: event.target.value })}
					/>
				</label>
				<label className={fieldClass} htmlFor={`${idPrefix}-until`}>
					结束日期
					<Input
						id={`${idPrefix}-until`}
						type="date"
						aria-label="结束日期"
						value={params.until}
						onChange={(event) => onChange({ ...params, until: event.target.value })}
					/>
				</label>
			</div>
			<label className={fieldClass} htmlFor={`${idPrefix}-timezone`}>
				{timezoneLabel}
				<Input
					id={`${idPrefix}-timezone`}
					aria-label={timezoneLabel}
					value={params.timezone}
					onChange={(event) => onChange(refreshTimezone(params, event.target.value))}
				/>
			</label>
			{compact ? (
				<p className="text-xs text-basalt-muted-foreground">仅刷新已结束的自然日，最多 31 天。</p>
			) : null}
			<fieldset
				aria-label="刷新维度"
				className={
					compact
						? "grid min-w-0 grid-cols-2 gap-2"
						: "flex flex-wrap gap-x-4 gap-y-2 sm:col-span-2 lg:col-span-3"
				}
			>
				<legend className="sr-only">刷新维度</legend>
				{REFRESH_DIMENSIONS.map((dimension) => (
					<label
						key={dimension}
						htmlFor={`${idPrefix}-${dimension}`}
						className="inline-flex cursor-pointer items-center gap-2 text-xs text-basalt-foreground"
					>
						<Checkbox
							id={`${idPrefix}-${dimension}`}
							checked={params.dimensions.includes(dimension)}
							onCheckedChange={(checked) =>
								onChange({
									...params,
									dimensions:
										checked === true
											? [...params.dimensions, dimension]
											: params.dimensions.filter((value) => value !== dimension),
								})
							}
						/>
						{REFRESH_LABELS[dimension]}
					</label>
				))}
			</fieldset>
			<label
				htmlFor={`${idPrefix}-force`}
				className={`inline-flex cursor-pointer items-center gap-2 text-xs text-basalt-foreground ${compact ? "" : "sm:col-span-2 lg:col-span-3"}`}
			>
				<Checkbox
					id={`${idPrefix}-force`}
					checked={params.force}
					onCheckedChange={(checked) => onChange({ ...params, force: checked === true })}
				/>
				强制重采已缓存日期
			</label>
		</div>
	);
}
