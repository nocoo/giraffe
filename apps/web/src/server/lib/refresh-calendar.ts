import { z } from "zod";
import {
	CONTRIBUTION_MAX_DAYS,
	contributionDates,
	type FactorySnapshot,
} from "../../lib/factory-types";
import { calendarDayBounds } from "./refresh-params";

export { CONTRIBUTION_MAX_DAYS, contributionDates };
export const CONTRIBUTION_CALENDAR_CHUNK_DAYS = 28;
export const contributionDate = z.iso.date();

const DAY_MS = 86_400_000;
type Contribution = NonNullable<FactorySnapshot["contribution"]>;
type ContributionDay = Contribution["days"][number];
type ContributionTypes = NonNullable<ContributionDay["types"]>;

const contributionTypeFields = {
	commits: "totalCommitContributions",
	issues: "totalIssueContributions",
	pullRequests: "totalPullRequestContributions",
	pullRequestReviews: "totalPullRequestReviewContributions",
	restricted: "restrictedContributionsCount",
	repositories: "totalRepositoryContributions",
} as const;

const count = (value: unknown): number | null =>
	typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;

export const contributionTypes = (data: Record<string, unknown> = {}): ContributionTypes =>
	Object.fromEntries(
		Object.entries(contributionTypeFields).map(([key, field]) => [key, count(data[field])]),
	) as ContributionTypes;

export type RefreshCalendarWindow = { since: string; until: string };
export type RefreshCalendarCoverage = {
	complete: boolean;
	reason:
		| "complete"
		| "missing"
		| "window_invalid"
		| "dates_invalid"
		| "dates_incomplete"
		| "total_invalid";
	window: RefreshCalendarWindow | null;
};
export type RefreshCalendarEvidence = {
	fetchedAt: unknown;
	window: unknown;
	days: unknown;
	total: unknown;
};

function precedingYear(anchor: unknown): RefreshCalendarWindow | null {
	if (typeof anchor !== "string") return null;
	const end = new Date(anchor);
	if (!Number.isFinite(end.getTime())) return null;
	const start = new Date(end);
	start.setUTCFullYear(end.getUTCFullYear() - 1);
	return { since: start.toISOString(), until: end.toISOString() };
}

export function contributionWindow(anchor: string): RefreshCalendarWindow {
	const window = precedingYear(anchor);
	if (!window) throw new RangeError("invalid contribution calendar anchor");
	return window;
}

const claimedWindow = (value: unknown): RefreshCalendarWindow | null => {
	if (!value || typeof value !== "object") return null;
	const { since, until } = value as Record<string, unknown>;
	if (typeof since !== "string" || typeof until !== "string") return null;
	return Number.isFinite(Date.parse(since)) && Number.isFinite(Date.parse(until))
		? { since, until }
		: null;
};
const sameWindow = (left: RefreshCalendarWindow, right: RefreshCalendarWindow) =>
	Date.parse(left.since) === Date.parse(right.since) &&
	Date.parse(left.until) === Date.parse(right.until);
const dateOf = (value: unknown): number | null => {
	if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
	const ms = Date.parse(`${value}T00:00:00.000Z`);
	return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? ms : null;
};
const validCount = (value: unknown) =>
	typeof value === "number" && Number.isFinite(value) && value >= 0;

export function datesInContributionWindow(window: RefreshCalendarWindow): string[] {
	return contributionDates(window.since.slice(0, 10), window.until.slice(0, 10));
}

export function annualCalendarCoverage(evidence: RefreshCalendarEvidence): RefreshCalendarCoverage {
	const window = claimedWindow(evidence.window);
	const canonical = precedingYear(evidence.fetchedAt);
	if (!evidence.fetchedAt || !evidence.window || evidence.days == null || evidence.total == null)
		return { complete: false, reason: "missing", window: null };
	if (!window || !canonical || !sameWindow(window, canonical))
		return { complete: false, reason: "window_invalid", window: canonical };
	const expected = datesInContributionWindow(canonical).map((date) =>
		Date.parse(`${date}T00:00:00.000Z`),
	);
	if (!Array.isArray(evidence.days) || !expected.length)
		return { complete: false, reason: "dates_invalid", window: canonical };
	const seen = new Set<number>();
	let previous: number | null = null;
	for (const day of evidence.days) {
		if (!day || typeof day !== "object")
			return { complete: false, reason: "dates_invalid", window: canonical };
		const record = day as Record<string, unknown>;
		const ms = dateOf(record.date);
		if (ms === null || !validCount(record.count) || seen.has(ms))
			return { complete: false, reason: "dates_invalid", window: canonical };
		if (previous !== null && ms !== previous + DAY_MS)
			return { complete: false, reason: "dates_invalid", window: canonical };
		seen.add(ms);
		previous = ms;
	}
	if (!expected.every((ms) => seen.has(ms)))
		return { complete: false, reason: "dates_incomplete", window: canonical };
	if (!validCount(evidence.total))
		return { complete: false, reason: "total_invalid", window: canonical };
	return { complete: true, reason: "complete", window: canonical };
}

export function savedAnnualCalendarCoverage(
	snapshot: FactorySnapshot | null | undefined,
): RefreshCalendarCoverage {
	return annualCalendarCoverage({
		fetchedAt: snapshot?.fetched_at,
		window: snapshot?.contributionObservation?.window,
		days: snapshot?.contribution?.days,
		total: snapshot?.contribution?.total,
	});
}

const makeContributionDay = (
	date: string,
	countValue: number,
	fetchedAt: string,
): ContributionDay => ({
	date,
	count: countValue,
	fetchedAt,
	observedAt: fetchedAt,
	breakdown: "unavailable",
});

export function materializeContributionDays(
	fetchedAt: string,
	window: RefreshCalendarWindow,
	rawDays: Array<{ date: string; count: number }>,
): ContributionDay[] | null {
	if (!rawDays.length) return null;
	const expected = datesInContributionWindow(window);
	if (!expected.length) return null;
	const byDate = new Map(rawDays.map((day) => [day.date, day.count]));
	return expected.map((date) => makeContributionDay(date, byDate.get(date) ?? 0, fetchedAt));
}

export function contributionFailureCode(coverage: RefreshCalendarCoverage): string {
	return coverage.reason === "complete"
		? "contributions:unavailable"
		: `contributions:coverage_${coverage.reason}`;
}

export function contributionCalendarChunkWindows(
	window: RefreshCalendarWindow,
	timezone: string,
	maxDays = CONTRIBUTION_CALENDAR_CHUNK_DAYS,
): RefreshCalendarWindow[] {
	const dates = datesInContributionWindow(window);
	const chunks: RefreshCalendarWindow[] = [];
	for (let index = 0; index < dates.length; index += maxDays) {
		const slice = dates.slice(index, index + maxDays);
		const first = slice[0];
		const last = slice.at(-1);
		if (first && last)
			chunks.push({
				since: calendarDayBounds(first, timezone).since,
				until: calendarDayBounds(last, timezone).until,
			});
	}
	return chunks;
}

export function contributionChunkFailedDates(
	window: RefreshCalendarWindow,
	failedRanges: RefreshCalendarWindow[],
	timezone = "Asia/Shanghai",
): Set<string> {
	const expected = datesInContributionWindow(window);
	const failed = new Set<string>();
	for (const range of failedRanges) {
		for (const date of expected) {
			const bounds = calendarDayBounds(date, timezone);
			if (bounds.since >= range.since && bounds.until <= range.until) failed.add(date);
		}
	}
	return failed;
}

export function mergeChunkedContributionDays(
	window: RefreshCalendarWindow,
	fetchedAt: string,
	priorDays: Array<{ date: string; count: number }> | undefined,
	chunkDays: Array<{ date: string; count: number }>,
	failedRanges: RefreshCalendarWindow[],
): { days: ContributionDay[]; partial: boolean; failedRanges: RefreshCalendarWindow[] } {
	const priorByDate = new Map((priorDays ?? []).map((day) => [day.date, day.count]));
	const fetchedByDate = new Map(chunkDays.map((day) => [day.date, day.count]));
	const failedDates = contributionChunkFailedDates(window, failedRanges);
	const days: ContributionDay[] = [];
	for (const date of datesInContributionWindow(window)) {
		const value = failedDates.has(date)
			? priorByDate.get(date)
			: (fetchedByDate.get(date) ?? priorByDate.get(date));
		if (value !== undefined) days.push(makeContributionDay(date, value, fetchedAt));
	}
	return { days, partial: failedRanges.length > 0, failedRanges };
}

export function contributionStatusFromMaterializedCalendar(
	materializedDays: ContributionDay[],
	calendarCoverageComplete: boolean,
	partial: boolean,
): FactorySnapshot["contributionStatus"] {
	if (!materializedDays.length) return "unavailable";
	return partial || !calendarCoverageComplete ? "partial" : "complete";
}

export function dedupeChunkContributionDays(
	chunks: RefreshCalendarWindow[],
	timezone: string,
	entries: Array<{ date: string; count: number; chunkIndex: number }>,
): Array<{ date: string; count: number }> {
	const ranked = new Map<
		string,
		{ date: string; count: number; chunkIndex: number; rank: number }
	>();
	for (const entry of entries) {
		const chunk = chunks[entry.chunkIndex];
		if (!chunk) continue;
		const bounds = calendarDayBounds(entry.date, timezone);
		const fullyInside = bounds.since >= chunk.since && bounds.until <= chunk.until ? 1_000_000 : 0;
		const rank = fullyInside + entry.chunkIndex;
		const prior = ranked.get(entry.date);
		if (!prior || entry.chunkIndex > prior.chunkIndex || rank > prior.rank)
			ranked.set(entry.date, { ...entry, rank });
	}
	return [...ranked.values()]
		.sort((left, right) => left.date.localeCompare(right.date))
		.map(({ date, count: countValue }) => ({ date, count: countValue }));
}
