import { Button, Link } from "@nocoo/basalt";
import { ArrowDown, ArrowUp, ArrowUpDown, Clock3, type LucideIcon } from "@nocoo/basalt/icons";
import type { ReactNode } from "react";
import { categoryColor } from "../../lib/chart-theme";
import {
	churnFilled,
	formatCount,
	formatPreciseDate,
	formatReview,
	formatTimeAgo,
	NUM_CELL,
	reviewBadgeVariant,
	takeChips,
} from "../../lib/format";
import { UserChip } from "../github-user";
import { CandyBadge } from "./candy-badge";
import { SlotBarChart } from "./charts";

export function LanguageLabel({ name }: { name: string | null | undefined }) {
	if (!name) return <span className="text-basalt-muted-foreground">—</span>;
	return (
		<span className="inline-flex items-center gap-1.5">
			<span
				className="size-2 shrink-0 rounded-full"
				style={{ backgroundColor: categoryColor(name) }}
				aria-hidden="true"
			/>
			{name}
		</span>
	);
}

export function RelativeTime({
	value,
	now,
	withIcon = false,
}: {
	value: string | null | undefined;
	now?: number;
	withIcon?: boolean;
}) {
	const timestamp = value ? Date.parse(value) : Number.NaN;
	if (!value || !Number.isFinite(timestamp)) {
		return <span className="text-basalt-muted-foreground">—</span>;
	}
	const relative = formatTimeAgo(value, now ?? Date.now(), true);
	const full = formatPreciseDate(value);
	return (
		<span className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap tabular-nums">
			{withIcon ? (
				<Clock3
					className="size-3.5 shrink-0 text-basalt-muted-foreground"
					strokeWidth={1.5}
					aria-hidden="true"
				/>
			) : null}
			<time dateTime={value} title={full}>
				{relative}
			</time>
		</span>
	);
}

export function SortButton({
	label,
	active,
	onClick,
	direction = "desc",
}: {
	label: string;
	active: boolean;
	onClick: () => void;
	direction?: "asc" | "desc";
}) {
	const Icon = active ? (direction === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
	return (
		<Button
			type="button"
			variant="ghost"
			size="sm"
			className="-mx-2 h-7 gap-1.5 px-2"
			aria-pressed={active}
			onClick={onClick}
		>
			{label}
			<Icon
				className={`size-3.5 ${active ? "text-basalt-foreground" : "text-basalt-muted-foreground/40"}`}
				aria-hidden="true"
			/>
		</Button>
	);
}

export function PersonCell({ login }: { login: string | null }) {
	return <UserChip login={login} size="sm" className="max-w-40" />;
}

export function LabelChips({
	labels,
	wrap = true,
}: {
	labels: readonly (string | { name: string })[];
	wrap?: boolean;
}) {
	const names = labels.map((label) => (typeof label === "string" ? label : label.name));
	if (names.length === 0) {
		return <span className="text-basalt-muted-foreground">—</span>;
	}
	const { shown, extra } = takeChips(names, 2);
	return (
		<span className={`inline-flex items-center gap-1 ${wrap ? "flex-wrap" : "flex-nowrap"}`}>
			{shown.map((name) => (
				<CandyBadge
					tone="gray"
					key={name}
					className="max-w-44 truncate border-transparent px-2 py-0.5 text-xs"
					title={name}
					style={{
						color: "var(--color-basalt-foreground)",
						backgroundColor: `color-mix(in srgb, ${categoryColor(name)} 24%, var(--color-basalt-secondary))`,
					}}
				>
					{name}
				</CandyBadge>
			))}
			{extra > 0 ? (
				<CandyBadge tone="gray" title={names.join("、")}>
					+{extra}
				</CandyBadge>
			) : null}
		</span>
	);
}

export function Meter({ filled, tone, label }: { filled: number; tone: string; label: string }) {
	const items = Array.from({ length: 8 }, (_, index) => ({
		color: index < filled ? tone : "bg-basalt-muted",
		height: 1,
	}));
	return (
		<SlotBarChart items={items} ariaLabel={label} heightClass="h-5" className="w-16 shrink-0" />
	);
}

export function ChurnMeter({ adds, dels, label }: { adds: number; dels: number; label: string }) {
	if (adds + dels === 0) {
		return <span className="text-basalt-muted-foreground">—</span>;
	}
	const items = [
		...Array.from({ length: adds }, () => ({ color: "bg-basalt-chart-5", height: 1 })),
		...Array.from({ length: dels }, () => ({ color: "bg-basalt-chart-11", height: 1 })),
	];
	return (
		<SlotBarChart items={items} ariaLabel={label} heightClass="h-5" className="w-16 shrink-0" />
	);
}

export function RecordTitleCell({
	icon: Icon,
	iconClassName = "text-basalt-muted-foreground",
	href,
	title,
	titleClassName = "font-medium",
	meta,
}: {
	icon: LucideIcon;
	iconClassName?: string;
	href: string;
	title: string;
	titleClassName?: string;
	meta?: ReactNode;
}) {
	return (
		<div className="flex min-w-0 items-start gap-2">
			<Icon
				className={`mt-0.5 size-4 shrink-0 ${iconClassName}`}
				strokeWidth={1.5}
				aria-hidden="true"
			/>
			<div className="min-w-0">
				<Link
					href={href}
					target="_blank"
					rel="noreferrer"
					className={`${titleClassName} text-basalt-foreground giraffe-wrap [overflow-wrap:anywhere] hover:text-basalt-primary`}
				>
					{title}
				</Link>
				{meta ? (
					<div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-basalt-muted-foreground">
						{meta}
					</div>
				) : null}
			</div>
		</div>
	);
}

export function PrStatusCell({
	draft,
	reviewDecision,
}: {
	draft: boolean;
	reviewDecision: string | null | undefined;
}) {
	return (
		<div className="flex flex-wrap gap-1">
			{draft ? <CandyBadge tone="purple">草稿</CandyBadge> : null}
			{reviewDecision ? (
				<CandyBadge tone={reviewBadgeVariant(reviewDecision)}>
					{formatReview(reviewDecision)}
				</CandyBadge>
			) : null}
			{!draft && !reviewDecision ? <span className="text-basalt-muted-foreground">—</span> : null}
		</div>
	);
}

export function PrChurnCell({
	additions,
	deletions,
	label,
}: {
	additions: number;
	deletions: number;
	label: string;
}) {
	const churn = churnFilled(additions, deletions);
	return (
		<div className="flex items-center justify-end gap-2">
			<ChurnMeter adds={churn.adds} dels={churn.dels} label={label} />
			<span className={NUM_CELL}>
				<span className="text-basalt-primary">+{formatCount(additions)}</span>
				<span className="text-basalt-muted-foreground">/</span>
				<span className="text-basalt-danger">−{formatCount(deletions)}</span>
			</span>
		</div>
	);
}
