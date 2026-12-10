import type { FactoryDay, FactoryEvent } from "../../../lib/factory-types";
import type { RefreshDay, RefreshMetricGuardEvent } from "../../../lib/refresh-types";
import type { Env } from "../../env";
import { actionsDayMissingBranch, refreshDayBounds } from "./history";
import {
	blankDay,
	calendarDate,
	type DayObservation,
	dayItems,
	inDay,
	observationPayload,
} from "./model";

const failureConclusions = new Set(["failure", "timed_out", "cancelled", "action_required"]);

/** Temporary safety net; set FACTORY_DAY_METRICS_ZERO_GUARD=0 to disable. */
export const FACTORY_DAY_METRICS_ZERO_GUARD_ENV = "FACTORY_DAY_METRICS_ZERO_GUARD";

export function factoryDayMetricsZeroGuardEnabled(env: Env): boolean {
	const raw = (env as unknown as Record<string, unknown>)[FACTORY_DAY_METRICS_ZERO_GUARD_ENV];
	if (raw === undefined || raw === "") return true;
	return raw !== "0" && raw !== "false";
}

export const FACTORY_DAY_METRIC_FIELDS = [
	"commits",
	"issueOpened",
	"issueClosed",
	"prOpened",
	"prMerged",
	"prClosed",
	"ciSuccess",
	"ciFailure",
	"releases",
] as const satisfies readonly (keyof FactoryDay)[];

/** Metrics protected when a refresh would accidentally zero a field (semantic narrowing exempt). */
export const FACTORY_DAY_METRICS_ZERO_GUARD_FIELDS = [
	"commits",
	"issueOpened",
	"issueClosed",
	"prOpened",
	"prMerged",
	"releases",
	"ciSuccess",
] as const satisfies readonly (keyof FactoryDay)[];

const populated = (day: FactoryDay) =>
	FACTORY_DAY_METRICS_ZERO_GUARD_FIELDS.some((field) => day[field] !== 0);

export function guardFactoryDayMetrics(
	priorDays: Record<string, FactoryDay> | undefined,
	nextDays: Record<string, FactoryDay>,
	repo: string,
	actionsVerified: (day: string) => boolean = () => true,
): { days: Record<string, FactoryDay>; warnings: RefreshMetricGuardEvent[] } {
	const warnings: RefreshMetricGuardEvent[] = [];
	if (!priorDays) return { days: nextDays, warnings };
	const days: Record<string, FactoryDay> = { ...nextDays };
	for (const [date, priorDay] of Object.entries(priorDays)) {
		if (!(date in nextDays)) {
			if (populated(priorDay)) {
				days[date] = { ...priorDay };
				for (const field of FACTORY_DAY_METRICS_ZERO_GUARD_FIELDS) {
					if (priorDay[field] !== 0)
						warnings.push({ code: "zero_guard_kept", repo, day: date, field });
				}
			}
			continue;
		}
		const merged: FactoryDay = { ...(days[date] ?? blankDay()) };
		for (const field of FACTORY_DAY_METRICS_ZERO_GUARD_FIELDS) {
			if (priorDay[field] !== 0 && merged[field] === 0) {
				if (field === "ciSuccess" && actionsVerified(date)) {
					warnings.push({ code: "verified_zero_allowed", repo, day: date, field });
					continue;
				}
				merged[field] = priorDay[field];
				warnings.push({ code: "zero_guard_kept", repo, day: date, field });
			}
		}
		if (!actionsVerified(date)) {
			merged.ciSuccess = priorDay.ciSuccess;
			merged.ciFailure = priorDay.ciFailure;
		}
		days[date] = merged;
	}
	return { days, warnings };
}

export function resyncFactoryMetricsTotals(
	metrics: { days: Record<string, FactoryDay> } & FactoryDay,
) {
	for (const field of FACTORY_DAY_METRIC_FIELDS) metrics[field] = 0;
	for (const day of Object.values(metrics.days))
		for (const field of FACTORY_DAY_METRIC_FIELDS) metrics[field] += day[field];
}

export function accumulateActionMetrics(
	metrics: FactoryDay,
	items: FactoryEvent[],
	defaultBranch: string | null,
	options: { repoTotals?: { ciOther: number; ciPending: number } } = {},
) {
	const seen = new Set<string>();
	for (const item of items) {
		if (seen.has(item.id)) continue;
		seen.add(item.id);
		const branch = item.activityRun?.head_branch ?? null;
		const onDefault = Boolean(defaultBranch && branch && branch === defaultBranch);
		if (item.conclusion === "success") {
			if (onDefault) metrics.ciSuccess++;
		} else if (failureConclusions.has(item.conclusion ?? "")) {
			if (onDefault) metrics.ciFailure++;
		} else if (item.state === "completed") {
			if (options.repoTotals) options.repoTotals.ciOther += 1;
		} else if (options.repoTotals) options.repoTotals.ciPending += 1;
	}
}

export function accumulateIssuePrMetrics(
	metrics: FactoryDay,
	dimension: "issues" | "prs",
	items: FactoryEvent[],
	lifecycle: FactoryEvent[],
	dayBounds: RefreshDay,
	timezone: string,
) {
	const opened = new Set<string>();
	const openedField = dimension === "issues" ? "issueOpened" : "prOpened";
	const countOpened = (item: FactoryEvent) => {
		if (
			!item.createdAt ||
			opened.has(item.id) ||
			calendarDate(item.createdAt, timezone) !== dayBounds.date
		)
			return;
		opened.add(item.id);
		metrics[openedField]++;
	};
	for (const item of lifecycle) {
		if (dimension === "issues" && inDay(item.closedAt, dayBounds.since, dayBounds.until))
			metrics.issueClosed++;
		if (dimension === "prs") {
			if (inDay(item.mergedAt, dayBounds.since, dayBounds.until)) metrics.prMerged++;
			else if (inDay(item.closedAt, dayBounds.since, dayBounds.until)) metrics.prClosed++;
		}
		countOpened(item);
	}
	for (const item of items) {
		countOpened(item);
		if (lifecycle.length === 0) {
			if (dimension === "issues" && inDay(item.closedAt, dayBounds.since, dayBounds.until))
				metrics.issueClosed++;
			if (dimension === "prs" && inDay(item.mergedAt, dayBounds.since, dayBounds.until))
				metrics.prMerged++;
		}
		if (
			dimension === "prs" &&
			inDay(item.closedAt, dayBounds.since, dayBounds.until) &&
			!inDay(item.mergedAt, dayBounds.since, dayBounds.until)
		)
			metrics.prClosed++;
	}
}

export function canVerifyDefaultBranchCiActions(actionsRow: DayObservation | undefined): boolean {
	if (actionsRow?.status !== "complete" || actionsDayMissingBranch(actionsRow)) return false;
	const items = observationPayload(actionsRow).items;
	return Array.isArray(items) && items.length > 0;
}

export function recomputeDefaultBranchCiFromActionsRow(
	bounds: RefreshDay,
	actionsRow: DayObservation | undefined,
	defaultBranch: string | null,
): Pick<FactoryDay, "ciSuccess" | "ciFailure"> {
	if (!actionsRow || !canVerifyDefaultBranchCiActions(actionsRow))
		return { ciSuccess: 0, ciFailure: 0 };
	const rawItems = observationPayload(actionsRow).items;
	const items = Array.isArray(rawItems) ? (rawItems as FactoryEvent[]) : [];
	const metrics = blankDay();
	accumulateActionMetrics(metrics, dayItems(items, bounds.since, bounds.until), defaultBranch);
	return { ciSuccess: metrics.ciSuccess, ciFailure: metrics.ciFailure };
}

export function metricsFromStoredDayObservations(
	day: RefreshDay,
	current: Map<string, DayObservation>,
	defaultBranch: string | null,
	timezone: string,
): FactoryDay {
	const metrics = blankDay();
	for (const dimension of ["commits", "issues", "prs", "actions", "releases"] as const) {
		const row = current.get(`${day.date}:${dimension}`);
		if (row?.status !== "complete") continue;
		const value = observationPayload(row);
		if (dimension === "commits") {
			metrics.commits = Number(value.count) || 0;
			continue;
		}
		const items = Array.isArray(value.items) ? (value.items as FactoryEvent[]) : [];
		if (dimension === "actions") {
			const ci = recomputeDefaultBranchCiFromActionsRow(day, row, defaultBranch);
			metrics.ciSuccess = ci.ciSuccess;
			metrics.ciFailure = ci.ciFailure;
			continue;
		}
		if (dimension === "issues" || dimension === "prs")
			accumulateIssuePrMetrics(metrics, dimension, items, [], day, timezone);
		else if (dimension === "releases") metrics.releases += items.length;
	}
	return metrics;
}

export function seedOutsideWindowMetrics(
	repoDays: Record<string, FactoryDay>,
	retainedDays: RefreshDay[],
	windowDayDates: Set<string>,
	current: Map<string, DayObservation>,
	priorDays: Record<string, FactoryDay> | undefined,
	defaultBranch: string | null,
	timezone: string,
) {
	const dimensions = ["commits", "issues", "prs", "actions", "releases"] as const;
	for (const day of retainedDays) {
		if (windowDayDates.has(day.date)) continue;
		const bounds = refreshDayBounds(day.date, timezone, current, day);
		const actionsRow = current.get(`${day.date}:actions`);
		const observed = dimensions.map((dimension) => current.get(`${day.date}:${dimension}`));
		if (
			!observed.some((row) => row !== undefined) ||
			observed.some((row) => row && row.status !== "complete")
		) {
			if (priorDays?.[day.date]) repoDays[day.date] = { ...blankDay(), ...priorDays[day.date] };
			else delete repoDays[day.date];
			continue;
		}
		const priorDay = priorDays?.[day.date];
		const merged: FactoryDay = {
			...metricsFromStoredDayObservations(bounds, current, defaultBranch, timezone),
		};
		if (priorDay) {
			if (!current.get(`${day.date}:commits`)) merged.commits = priorDay.commits;
			if (!current.get(`${day.date}:issues`)) {
				merged.issueOpened = priorDay.issueOpened;
				merged.issueClosed = priorDay.issueClosed;
			}
			if (!current.get(`${day.date}:prs`)) {
				merged.prOpened = priorDay.prOpened;
				merged.prMerged = priorDay.prMerged;
				merged.prClosed = priorDay.prClosed;
			}
			if (!current.get(`${day.date}:releases`)) merged.releases = priorDay.releases;
			if (!canVerifyDefaultBranchCiActions(actionsRow)) {
				merged.ciSuccess = priorDay.ciSuccess;
				merged.ciFailure = priorDay.ciFailure;
			}
		}
		repoDays[day.date] = merged;
	}
}
