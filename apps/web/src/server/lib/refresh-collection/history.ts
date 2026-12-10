import type { FactoryCoverage, FactoryDay, FactoryWindow } from "../../../lib/factory-types";
import type { RefreshActionsObservationAudit, RefreshDay } from "../../../lib/refresh-types";
import { calendarDayBounds } from "../refresh-params";
import type { Dimension } from "./dimensions";
import {
	type CollectionContext,
	type DayObservation,
	type Node,
	observationPayload,
	text,
	unavailable,
	untilExclusive,
} from "./model";

export const PUBLICATION_DAYS = 90;

export function mergeWindows(windows: FactoryWindow[]): FactoryWindow[] {
	const merged: FactoryWindow[] = [];
	for (const window of [...windows].sort(
		(left, right) => Date.parse(left.since) - Date.parse(right.since),
	)) {
		const last = merged.at(-1);
		if (
			last &&
			last.timezone === window.timezone &&
			Date.parse(window.since) - Date.parse(last.until) <= 1
		) {
			merged[merged.length - 1] = {
				...last,
				until: Date.parse(window.until) > Date.parse(last.until) ? window.until : last.until,
			};
			continue;
		}
		merged.push({ ...window });
	}
	return merged;
}

export function reusableDayObservation(row: DayObservation, dimension: string): boolean {
	if (row.status !== "complete") return false;
	if (dimension !== "issues" && dimension !== "prs") return true;
	return observationPayload(row).inventoryComplete === true;
}

function actionItemsMissingBranch(row: DayObservation): boolean {
	if (row.dimension !== "actions" || row.status !== "complete") return false;
	const items = observationPayload(row).items;
	if (!Array.isArray(items)) return false;
	return items.some((item) => {
		const branch = (item as { activityRun?: { head_branch?: unknown } }).activityRun?.head_branch;
		return typeof branch !== "string" || branch.trim() === "";
	});
}

export function actionsDayMissingBranch(row: DayObservation | undefined): boolean {
	return row !== undefined && actionItemsMissingBranch(row);
}

export function dayBoundsFromObservation(row: DayObservation): RefreshDay {
	const payload = observationPayload(row);
	return { date: row.day, since: String(payload.since), until: String(payload.until) };
}

export function refreshDayBounds(
	date: string,
	timezone: string,
	current: Map<string, DayObservation>,
	fallback: RefreshDay,
): RefreshDay {
	for (const dimension of ["commits", "issues", "prs", "actions", "releases"] as const) {
		const row = current.get(`${date}:${dimension}`);
		if (row) return dayBoundsFromObservation(row);
	}
	return fallback.date === date ? fallback : calendarDayBounds(date, timezone);
}

export function dayNeedsRefresh(
	context: CollectionContext,
	previous: DayObservation[],
	day: RefreshDay,
	dimension: string,
): boolean {
	if (context.run.params.force) return true;
	const row = previous.find((entry) => entry.day === day.date && entry.dimension === dimension);
	if (!row) return true;
	if (dimension === "actions") {
		if (actionItemsMissingBranch(row)) return true;
		if (
			context.run.params.lookbackDays !== undefined &&
			context.days.some((d) => d.date === day.date)
		)
			return true;
	}
	if (dimension === "issues" || dimension === "prs") {
		const latest = context.days.at(-1)?.date;
		if (latest && day.date === latest) return true;
	}
	return !reusableDayObservation(row, dimension);
}

export function actionsObservationRow(
	previous: DayObservation[],
	day: string,
): DayObservation | undefined {
	return previous.find((entry) => entry.day === day && entry.dimension === "actions");
}

export function actionRepairDays(
	windowDayDates: Set<string>,
	retainedDays: RefreshDay[],
	previous: DayObservation[],
	priorMetricDays: Record<string, FactoryDay> | undefined,
): RefreshDay[] {
	const repair: RefreshDay[] = [];
	const seen = new Set<string>();
	for (const day of retainedDays) {
		if (windowDayDates.has(day.date) || seen.has(day.date)) continue;
		seen.add(day.date);
		const row = actionsObservationRow(previous, day.date);
		const prior = priorMetricDays?.[day.date];
		const needsRepair = !row
			? prior !== undefined && Math.max(prior.ciFailure ?? 0, prior.ciSuccess ?? 0) > 0
			: actionItemsMissingBranch(row);
		if (needsRepair) repair.push(day);
	}
	return repair;
}

export function auditActionsObservations(
	repo: string,
	windowDayDates: Set<string>,
	retainedDays: RefreshDay[],
	previous: DayObservation[],
): RefreshActionsObservationAudit {
	let outsideWindowDays = 0;
	let missingObservationDays = 0;
	let missingBranchDays = 0;
	for (const day of retainedDays) {
		if (windowDayDates.has(day.date)) continue;
		outsideWindowDays++;
		const row = actionsObservationRow(previous, day.date);
		if (!row) missingObservationDays++;
		else if (actionItemsMissingBranch(row)) missingBranchDays++;
		else {
			const items = observationPayload(row).items;
			if (!Array.isArray(items) || items.length === 0) missingObservationDays++;
		}
	}
	return { repo, outsideWindowDays, missingObservationDays, missingBranchDays };
}

export function publicationDays(
	context: CollectionContext,
	rows: DayObservation[],
	priorMetricDays?: Record<string, FactoryDay>,
): RefreshDay[] {
	const days = new Map<string, RefreshDay>();
	for (const row of rows) {
		if (days.has(row.day)) continue;
		days.set(row.day, dayBoundsFromObservation(row));
	}
	for (const day of context.days) days.set(day.date, day);
	if (priorMetricDays) {
		for (const date of Object.keys(priorMetricDays)) {
			if (!days.has(date)) days.set(date, calendarDayBounds(date, context.run.params.timezone));
		}
	}
	return [...days.values()]
		.sort((first, second) => first.date.localeCompare(second.date))
		.slice(-PUBLICATION_DAYS);
}

export function dayCoverage(
	context: CollectionContext,
	dimension: string,
	days: RefreshDay[],
	current: Map<string, DayObservation>,
	result: Dimension | undefined,
	needed: string[],
): { coverage: FactoryCoverage & { completeWindows: FactoryWindow[] }; settled: boolean } {
	const selected = days.map((day) => current.get(`${day.date}:${dimension}`));
	const stored = selected.filter((row): row is DayObservation => row !== undefined);
	const settled = stored
		.filter((row) => reusableDayObservation(row, dimension))
		.map((row) => ({ row, payload: observationPayload(row) }));
	const available = settled.filter(({ payload }) => payload.unavailable !== true);
	const settledReason =
		settled
			.map(({ payload }) => text(payload.reason))
			.find((reason): reason is string => reason !== null) ?? "unavailable";
	const missing =
		selected.length !== stored.length ||
		stored.some((row) => !reusableDayObservation(row, dimension));
	const latest = [...stored].sort((first, second) =>
		second.fetched_at.localeCompare(first.fetched_at),
	)[0];
	const inventoryComplete =
		dimension === "issues" || dimension === "prs"
			? (result?.inventoryComplete ??
				(latest ? observationPayload(latest).inventoryComplete === true : false))
			: undefined;
	const sources = new Set(stored.map((row) => text(observationPayload(row).source) ?? "unknown"));
	const times = stored
		.filter((row) => row.status !== "unavailable")
		.map((row) => row.fetched_at)
		.filter(Boolean)
		.sort();
	const windowFor = (payload: Node): FactoryWindow => ({
		since: String(payload.since),
		until: untilExclusive(String(payload.until)),
		timezone: context.run.params.timezone,
	});
	return {
		settled: selected.length > 0 && !missing,
		coverage: {
			...unavailable(dimension),
			...(inventoryComplete === undefined ? {} : { inventoryComplete }),
			source: sources.size > 1 ? "mixed" : ([...sources][0] ?? "unavailable"),
			status:
				available.length === selected.length
					? "complete"
					: available.length || selected.some((row) => row?.status === "partial")
						? "partial"
						: "unavailable",
			pages: result || (dimension === "commits" && needed.includes(dimension)) ? 1 : 0,
			fetchedAt: times[0] ?? null,
			sourceFetchedAt: times.at(-1) ?? null,
			observed: available.length,
			...(dimension === "alerts"
				? { availableWindows: mergeWindows(available.map(({ payload }) => windowFor(payload))) }
				: {}),
			reason:
				available.length === selected.length ? null : missing ? "missing_days" : settledReason,
			completeWindows: mergeWindows(settled.map(({ payload }) => windowFor(payload))),
			strategy: needed.includes(dimension) ? "incremental" : "reused",
		},
	};
}
