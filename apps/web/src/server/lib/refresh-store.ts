import type {
	RefreshFailureDetail,
	RefreshMetricGuardEvent,
	RefreshParams,
	RefreshRun,
	RefreshRunTimings,
	RefreshStepTiming,
} from "../../lib/refresh-types";
import type { Db } from "./db/d1";
import { createId } from "./id";

type Row = { payload: string };
export type RequestCounts = { graphql: number; rest: number };
const decode = (row: Row | null): RefreshRun | null =>
	row ? (JSON.parse(row.payload) as RefreshRun) : null;
export const terminalRefreshStatus = (status: RefreshRun["status"]): boolean =>
	status !== "queued" && status !== "running";
export const emptyRefreshTimings = (at: string): RefreshRunTimings => ({
	queuedAt: at,
	a: null,
	repos: [],
});
const stepTiming = (startedAt: string): RefreshStepTiming => ({
	startedAt,
	finishedAt: null,
	attempts: 0,
});
function updateStepTiming(
	run: RefreshRun,
	update: (entry: RefreshStepTiming) => Partial<RefreshStepTiming>,
	reused = false,
): RefreshRun {
	const timings = run.timings;
	if (!timings) return run;
	if (run.phase === "account")
		return timings.a
			? {
					...run,
					timings: {
						...timings,
						a: { ...timings.a, ...update(timings.a), reused: timings.a.reused || reused },
					},
				}
			: run;
	const index = run.completedRepos;
	const entry = timings.repos[index];
	if (!entry || entry.repo !== run.repos[index]) return run;
	return {
		...run,
		timings: {
			...timings,
			repos: timings.repos.map((item, position) =>
				position === index ? { ...entry, ...update(entry) } : item,
			),
		},
	};
}
export function startRefreshStep(run: RefreshRun, at: string): RefreshRun {
	const timings = run.timings;
	if (!timings) return run;
	if (run.phase === "account")
		return timings.a
			? run
			: { ...run, timings: { ...timings, a: { ...stepTiming(at), reused: false } } };
	const index = run.completedRepos;
	const repo = run.repos[index];
	if (!repo || timings.repos[index]?.repo === repo) return run;
	return {
		...run,
		timings: {
			...timings,
			repos: [...timings.repos.slice(0, index), { repo, ...stepTiming(at) }],
		},
	};
}
export const completeRefreshStepAttempt = (
	run: RefreshRun,
	at: string,
	done: boolean,
	reused = false,
): RefreshRun =>
	updateStepTiming(
		run,
		(entry) => ({ attempts: entry.attempts + 1, finishedAt: done ? at : null }),
		reused,
	);
export const closeRefreshStep = (run: RefreshRun, at: string): RefreshRun =>
	updateStepTiming(run, (entry) => ({ finishedAt: entry.finishedAt ?? at }));
export const emptyRequestBreakdown = (): RefreshRun["requestBreakdown"] => ({
	total: 0,
	graphql: 0,
	rest: 0,
	a: { graphql: 0, rest: 0 },
	b: { graphql: 0, rest: 0 },
});
export function addRefreshRequests(
	run: RefreshRun,
	scope: "a" | "b",
	counts: RequestCounts,
): RefreshRun {
	const prev = run.requestBreakdown[scope];
	const next = {
		...run.requestBreakdown,
		[scope]: { graphql: prev.graphql + counts.graphql, rest: prev.rest + counts.rest },
	};
	next.graphql = next.a.graphql + next.b.graphql;
	next.rest = next.a.rest + next.b.rest;
	next.total = next.graphql + next.rest;
	return { ...run, requests: next.total, requestBreakdown: next };
}
export function addRefreshActionsObservationAudit(
	run: RefreshRun,
	audit: import("../../lib/refresh-types").RefreshActionsObservationAudit,
): RefreshRun {
	return {
		...run,
		actionsObservationAudit: [...(run.actionsObservationAudit ?? []), audit],
	};
}
export function addRefreshMetricGuardEvents(
	run: RefreshRun,
	events: RefreshMetricGuardEvent[],
): RefreshRun {
	if (!events.length) return run;
	return {
		...run,
		metricGuardEvents: [...(run.metricGuardEvents ?? []), ...events],
	};
}
export function addRefreshPartialReasons(
	run: RefreshRun,
	repo: string | null,
	codes: string[],
	failures: RefreshFailureDetail[] = [],
): RefreshRun {
	if (!codes.length && !failures.length) return run;
	const existing = run.partialReasons.find((entry) => entry.repo === repo);
	if (!existing)
		return {
			...run,
			partialReasons: [...run.partialReasons, partialReason(repo, codes, [], failures)],
		};
	return {
		...run,
		partialReasons: run.partialReasons.map((entry) =>
			entry.repo === repo
				? partialReason(repo, [...entry.codes, ...codes], entry.failures ?? [], failures)
				: entry,
		),
	};
}
function partialReason(
	repo: string | null,
	codes: string[],
	existing: RefreshFailureDetail[],
	incoming: RefreshFailureDetail[],
) {
	const merged = mergeFailures(existing, incoming);
	return {
		repo,
		codes: [...new Set(codes)].sort(),
		...(merged.length ? { failures: merged } : {}),
	};
}
function mergeFailures(
	existing: RefreshFailureDetail[],
	incoming: RefreshFailureDetail[],
): RefreshFailureDetail[] {
	const merged = new Map(existing.map((failure) => [JSON.stringify(failure), failure]));
	for (const failure of incoming) merged.set(JSON.stringify(failure), failure);
	return [...merged.values()].slice(0, 20);
}
export function cancelRefreshRun(run: RefreshRun, at: string): RefreshRun {
	if (terminalRefreshStatus(run.status)) return run;
	return {
		...run,
		status: "cancelled",
		phase: "done",
		cancelRequested: true,
		updatedAt: at,
		finishedAt: at,
	};
}
export async function getRefreshRun(db: Db, account: string, id: string) {
	return decode(
		await db
			.prepare("SELECT payload FROM refresh_runs WHERE account_id=? AND id=?")
			.bind(account, id)
			.first<Row>(),
	);
}
export async function activeRefreshRun(db: Db, account: string) {
	return decode(
		await db
			.prepare(
				"SELECT payload FROM refresh_runs WHERE account_id=? AND status IN ('queued','running') ORDER BY CASE status WHEN 'running' THEN 0 ELSE 1 END,created_at,id LIMIT 1",
			)
			.bind(account)
			.first<Row>(),
	);
}
export async function scheduledRefreshRun(db: Db, account: string, day: string) {
	return decode(
		await db
			.prepare(
				"SELECT payload FROM refresh_runs WHERE account_id=? AND trigger='scheduled' AND schedule_day=?",
			)
			.bind(account, day)
			.first<Row>(),
	);
}
export async function listRefreshRuns(db: Db, account: string) {
	const rows = await db
		.prepare(
			"SELECT payload FROM refresh_runs WHERE account_id=? ORDER BY created_at DESC,id DESC LIMIT 50",
		)
		.bind(account)
		.all<Row>();
	return rows.results.map((row) => JSON.parse(row.payload) as RefreshRun);
}
export async function createRefreshRun(
	db: Db,
	accountId: string,
	params: RefreshParams,
	trigger: RefreshRun["trigger"],
	now: string,
	scheduleDay: string | null = null,
): Promise<RefreshRun> {
	const run: RefreshRun = {
		id: createId(),
		accountId,
		params,
		trigger,
		status: "queued",
		phase: "account",
		repos: [],
		completedRepos: 0,
		requests: 0,
		requestBreakdown: emptyRequestBreakdown(),
		partialReasons: [],
		partial: false,
		aReused: false,
		cancelRequested: false,
		errorCode: null,
		createdAt: now,
		updatedAt: now,
		finishedAt: null,
		timings: emptyRefreshTimings(now),
	};
	await db
		.prepare(
			"INSERT INTO refresh_runs(id,account_id,status,trigger,schedule_day,payload,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
		)
		.bind(run.id, accountId, run.status, trigger, scheduleDay, JSON.stringify(run), now, now)
		.run();
	return run;
}
const cancelWins =
	"json_extract(refresh_runs.payload,'$.cancelRequested')=1 AND json_extract(next.payload,'$.status') IN ('completed','partial','failed')";
const cancelledAt =
	"coalesce(json_extract(refresh_runs.payload,'$.finishedAt'),json_extract(next.payload,'$.finishedAt'),json_extract(next.payload,'$.updatedAt'))";
export async function saveRefreshRun(db: Db, run: RefreshRun): Promise<RefreshRun | null> {
	const row = await db
		.prepare(
			`WITH next(payload) AS (VALUES(?)) UPDATE refresh_runs SET status=CASE WHEN ${cancelWins} THEN 'cancelled' ELSE json_extract(next.payload,'$.status') END,payload=json_set(next.payload,'$.cancelRequested',json(CASE WHEN json_extract(refresh_runs.payload,'$.cancelRequested')=1 OR json_extract(next.payload,'$.cancelRequested')=1 THEN 'true' ELSE 'false' END),'$.status',CASE WHEN ${cancelWins} THEN 'cancelled' ELSE json_extract(next.payload,'$.status') END,'$.phase',CASE WHEN ${cancelWins} THEN 'done' ELSE json_extract(next.payload,'$.phase') END,'$.finishedAt',CASE WHEN ${cancelWins} THEN ${cancelledAt} ELSE json_extract(next.payload,'$.finishedAt') END),updated_at=CASE WHEN ${cancelWins} THEN ${cancelledAt} ELSE ? END,writer_revision=writer_revision+1 FROM next WHERE refresh_runs.account_id=? AND refresh_runs.id=? RETURNING payload`,
		)
		.bind(JSON.stringify(run), run.updatedAt, run.accountId, run.id)
		.first<Row>();
	return decode(row);
}
export type RefreshCancelRequest = { run: RefreshRun | null; requested: boolean };
export async function requestRefreshCancel(
	db: Db,
	account: string,
	id: string,
	at: string,
): Promise<RefreshCancelRequest> {
	const result = await db
		.prepare(
			"UPDATE refresh_runs SET status=CASE WHEN status='queued' THEN 'cancelled' ELSE status END,payload=json_set(payload,'$.cancelRequested',json('true'),'$.updatedAt',?,'$.status',CASE WHEN status='queued' THEN 'cancelled' ELSE json_extract(payload,'$.status') END,'$.phase',CASE WHEN status='queued' THEN 'done' ELSE json_extract(payload,'$.phase') END,'$.finishedAt',CASE WHEN status='queued' THEN ? ELSE json_extract(payload,'$.finishedAt') END),updated_at=?,writer_revision=writer_revision+1 WHERE account_id=? AND id=? AND status IN ('queued','running')",
		)
		.bind(at, at, at, account, id)
		.run();
	return { run: await getRefreshRun(db, account, id), requested: result.meta.changes > 0 };
}
