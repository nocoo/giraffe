export const NUM_HEAD = "text-right";
export const NUM_CELL = "text-right tabular-nums";
export const DATE_CELL = "text-right tabular-nums whitespace-nowrap text-basalt-muted-foreground";
export const DISPLAY_TIMEZONE = "Asia/Shanghai";

export type CandyTone =
	| "green"
	| "amber"
	| "orange"
	| "red"
	| "rose"
	| "teal"
	| "sky"
	| "blue"
	| "purple"
	| "indigo"
	| "gray";

const CANDY_CLASS: Record<CandyTone, string> = {
	green: "bg-[hsl(var(--basalt-accent-4))]",
	amber: "bg-[hsl(var(--basalt-accent-6))]",
	orange: "bg-[hsl(var(--basalt-accent-7))]",
	red: "bg-[hsl(var(--basalt-accent-8))]",
	rose: "bg-[hsl(var(--basalt-accent-9))]",
	teal: "bg-[hsl(var(--basalt-accent-3))]",
	sky: "bg-[hsl(var(--basalt-accent-2))]",
	blue: "bg-[hsl(var(--basalt-accent-1))]",
	purple: "bg-[hsl(var(--basalt-accent-10))]",
	indigo: "bg-[hsl(var(--basalt-accent-11))]",
	gray: "bg-[hsl(var(--basalt-accent-12))]",
};

export function candyClass(tone: CandyTone): string {
	const fg =
		tone === "gray" ? "text-basalt-foreground basalt-dark:text-basalt-background" : "text-white";
	return `border-transparent ${fg} ${CANDY_CLASS[tone]}`;
}

const COUNT_FMT = new Intl.NumberFormat("zh-CN");

export function formatDate(value: string | null | undefined, timeZone = DISPLAY_TIMEZONE): string {
	const timestamp = value ? Date.parse(value) : Number.NaN;
	if (!Number.isFinite(timestamp)) return "—";
	const parts = Object.fromEntries(
		new Intl.DateTimeFormat("en-GB", {
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			minute: "2-digit",
			hourCycle: "h23",
			timeZone,
		})
			.formatToParts(timestamp)
			.map(({ type, value }) => [type, value]),
	);
	return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

export function formatDayRange(day: string, lastDay = day, timeZone = "UTC"): string {
	const end = Date.parse(lastDay) + 86_400_000;
	if (!Number.isFinite(Date.parse(day)) || !Number.isFinite(end)) return "—";
	return `${day} 00:00 → ${new Date(end).toISOString().slice(0, 10)} 00:00 (${timeZone})`;
}

export function formatPreciseDate(
	value: string | null | undefined,
	timeZone = DISPLAY_TIMEZONE,
): string {
	const timestamp = value ? Date.parse(value) : Number.NaN;
	if (!Number.isFinite(timestamp)) return "时间未知";
	return new Intl.DateTimeFormat("zh-CN", {
		dateStyle: "medium",
		timeStyle: "medium",
		hourCycle: "h23",
		timeZone,
	}).format(timestamp);
}

export function formatTimeAgo(
	value: string | null | undefined,
	now: number,
	compact = false,
): string {
	const elapsed = now - (value ? Date.parse(value) : Number.NaN);
	if (!Number.isFinite(elapsed)) return "时间未知";
	const seconds = Math.floor(Math.abs(elapsed) / 1000);
	if (compact && elapsed >= 0 && seconds < 60) return "刚刚";
	const duration = [
		seconds >= 86400 ? `${Math.floor(seconds / 86400)} 天` : "",
		seconds >= 3600 ? `${Math.floor(seconds / 3600) % 24} 小时` : "",
		seconds >= 60 ? `${Math.floor(seconds / 60) % 60} 分` : "",
		`${seconds % 60} 秒`,
	]
		.filter(Boolean)
		.slice(0, compact ? 1 : undefined)
		.join(" ");
	return `${duration}${elapsed < 0 ? "后（晚于本机时间）" : "前"}`;
}

export function formatCount(value: number): string {
	return COUNT_FMT.format(value);
}

export function formatDays(value: number): string {
	return `${formatCount(value)} 天`;
}

export function formatExpiryCountdown(
	value: string | null | undefined,
	now: number,
): { label: string; expired: boolean; days: number | null } {
	const target = value ? Date.parse(value) : Number.NaN;
	if (!Number.isFinite(target) || !Number.isFinite(now)) {
		return { label: "到期时间未知", expired: false, days: null };
	}
	const remainingMs = target - now;
	if (remainingMs <= 0) return { label: "已过期", expired: true, days: 0 };
	const days = Math.ceil(remainingMs / 86_400_000);
	return { label: `还有 ${formatDays(days)}到期`, expired: false, days };
}

export function initials(name: string): string {
	const trimmed = name.trim();
	if (trimmed === "") return "?";
	const gap = trimmed.lastIndexOf(" ");
	return (
		gap < 0 ? trimmed.slice(0, 2) : `${trimmed.slice(0, 1)}${trimmed.slice(gap + 1, gap + 2)}`
	).toUpperCase();
}

const HEALTH: Record<"strong" | "watch" | "risky", [string, CandyTone]> = {
	strong: ["健康", "green"],
	watch: ["观察", "amber"],
	risky: ["风险", "red"],
};
const VISIBILITY: Record<string, [string, CandyTone]> = {
	private: ["私有", "purple"],
	public: ["公开", "blue"],
};
const REVIEW: Record<string, [string, CandyTone]> = {
	APPROVED: ["已批准", "green"],
	CHANGES_REQUESTED: ["需修改", "rose"],
	REVIEW_REQUIRED: ["待审查", "amber"],
};
const SEVERITY_TONE: Record<string, CandyTone> = {
	critical: "red",
	high: "red",
	medium: "orange",
	moderate: "orange",
	low: "teal",
};
const REASON_TONE: Record<string, CandyTone> = {
	assign: "sky",
	review_requested: "sky",
	mention: "purple",
	team_mention: "purple",
	comment: "teal",
	ci_activity: "teal",
	author: "amber",
	state_change: "amber",
	security_alert: "red",
};
const SOURCE_TONES: readonly [string, CandyTone][] = [
	["dependabot", "teal"],
	["code", "blue"],
	["secret", "purple"],
];
const CONCLUSION: Record<string, [string, CandyTone]> = {
	success: ["成功", "green"],
	failure: ["失败", "red"],
	cancelled: ["取消", "gray"],
	skipped: ["跳过", "gray"],
};
const RUN_STATUS: Record<string, string> = {
	completed: "完成",
	in_progress: "进行中",
	queued: "排队",
};
const FRESHNESS_FALLBACK = [Number.POSITIVE_INFINITY, 1, "bg-basalt-chart-5/25"] as const;
const FRESHNESS: readonly (readonly [number, number, string])[] = [
	[7, 8, "bg-basalt-chart-5"],
	[30, 5, "bg-basalt-chart-5/75"],
	[90, 3, "bg-basalt-chart-5/50"],
];
const freshnessBand = (days: number) =>
	FRESHNESS.find(([limit]) => days <= limit) ?? FRESHNESS_FALLBACK;

export const formatHealth = (health: "strong" | "watch" | "risky"): string => HEALTH[health][0];
export const healthBadgeVariant = (health: "strong" | "watch" | "risky"): CandyTone =>
	HEALTH[health][1];
export const formatVisibility = (value: string): string =>
	VISIBILITY[value.toLowerCase()]?.[0] ?? value;
export const visibilityBadgeVariant = (value: string): CandyTone =>
	VISIBILITY[value.toLowerCase()]?.[1] ?? "gray";
export const severityBadgeVariant = (severity: string): CandyTone =>
	SEVERITY_TONE[severity.toLowerCase()] ?? "gray";
export const formatReview = (decision: string | null): string =>
	decision ? (REVIEW[decision]?.[0] ?? decision) : "—";
export const reviewBadgeVariant = (decision: string | null): CandyTone =>
	(decision && REVIEW[decision]?.[1]) || "gray";
export const reasonBadgeVariant = (reason: string): CandyTone => REASON_TONE[reason] ?? "gray";
export const sourceBadgeVariant = (source: string): CandyTone => {
	const key = source.toLowerCase();
	return SOURCE_TONES.find(([token]) => key.includes(token))?.[1] ?? "gray";
};
export const conclusionBadgeVariant = (conclusion: string | null): CandyTone =>
	(conclusion && CONCLUSION[conclusion]?.[1]) || "gray";
export const formatConclusion = (conclusion: string | null): string =>
	conclusion ? (CONCLUSION[conclusion]?.[0] ?? conclusion) : "—";
export const formatRunStatus = (status: string): string => RUN_STATUS[status] ?? status;
export const freshnessFilled = (days: number): number => freshnessBand(days)[1];
export const freshnessTone = (days: number): string => freshnessBand(days)[2];

export function takeChips<T>(items: T[], limit = 2): { shown: T[]; extra: number } {
	return items.length <= limit
		? { shown: items, extra: 0 }
		: { shown: items.slice(0, limit), extra: items.length - limit };
}

export function daysBetween(fetchedAt: string, earlier: string | null): number {
	if (!earlier) return 9999;
	const ms = Date.parse(fetchedAt) - Date.parse(earlier);
	return Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 86_400_000)) : 9999;
}

export function meterFilled(value: number, max: number, total = 8): number {
	return value <= 0 || max <= 0 ? 0 : Math.max(1, Math.round((value / max) * total));
}

export const maxCount = (values: number[]): number =>
	values.reduce((max, value) => (value > max ? value : max), 0);

export function churnFilled(additions: number, deletions: number): { adds: number; dels: number } {
	const total = additions + deletions;
	if (total <= 0) return { adds: 0, dels: 0 };
	const adds = Math.round((additions / total) * 8);
	return { adds, dels: 8 - adds };
}
