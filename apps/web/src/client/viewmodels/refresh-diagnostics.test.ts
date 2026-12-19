import { beforeEach, describe, expect, it, vi } from "bun:test";
import type { RefreshPartialReason, RefreshRun } from "../../lib/refresh-types";
import { apiGet } from "../lib/api";
import { ApiError } from "../lib/error-ui";
import {
	canCancelRefresh,
	defaultRefreshParams,
	formatRefreshDuration,
	mergeRefreshRuns,
	RefreshViewModel,
	refreshAccountRow,
	refreshCurrentStep,
	refreshDuration,
	refreshDurationLabel,
	refreshFailureText,
	refreshHistoryRows,
	refreshProblemRepos,
	refreshProgressOf,
	refreshReasons,
	refreshRepoRows,
	refreshRequestNote,
	refreshRequestRows,
	refreshScopeLabel,
	refreshStepTiming,
	refreshTimingRows,
	refreshWindowLabel,
} from "./refresh";
import { setActiveAccountId } from "./session";

vi.mock("../lib/api", () => ({ apiGet: vi.fn(), apiPost: vi.fn() }));

const NOW = Date.parse("2026-10-29T04:10:00Z");

function makeRun(overrides: Partial<RefreshRun> = {}): RefreshRun {
	return {
		id: "run-1",
		accountId: "account-1",
		params: {
			...defaultRefreshParams(new Date("2026-10-29T04:00:00Z")),
			dimensions: ["commits", "issues", "prs", "actions", "releases", "alerts"],
		},
		trigger: "manual",
		status: "running",
		phase: "repos",
		repos: ["nocoo/app", "nocoo/web"],
		completedRepos: 1,
		requests: 6,
		requestBreakdown: {
			total: 6,
			graphql: 2,
			rest: 4,
			a: { graphql: 1, rest: 0 },
			b: { graphql: 1, rest: 4 },
		},
		partialReasons: [],
		partial: false,
		aReused: false,
		cancelRequested: false,
		errorCode: null,
		createdAt: "2026-10-29T04:00:00Z",
		updatedAt: "2026-10-29T04:08:00Z",
		finishedAt: null,
		...overrides,
	};
}

const reason = (value: Partial<RefreshPartialReason>): RefreshPartialReason => ({
	repo: "nocoo/app",
	codes: [],
	...value,
});

beforeEach(() => {
	vi.resetAllMocks();
	setActiveAccountId("account-1");
});

describe("refresh diagnostics and summaries", () => {
	it("labels scope, window, current step, and cancel eligibility", () => {
		expect(refreshScopeLabel(makeRun({ params: { ...makeRun().params, lookbackDays: 90 } }))).toBe(
			"历史回填 · 仅星标仓库 · 90 天",
		);
		expect(refreshScopeLabel(makeRun({ params: { ...makeRun().params, repo: "nocoo/app" } }))).toBe(
			"单仓库 · nocoo/app",
		);
		expect(refreshScopeLabel(makeRun({ trigger: "scheduled" }))).toBe("每日自动 · 默认范围");
		expect(refreshScopeLabel(makeRun())).toBe("手动 · 默认范围");
		expect(refreshWindowLabel(makeRun())).toBe("2026-10-28 → 2026-10-28 · Asia/Shanghai");

		expect(refreshCurrentStep(makeRun({ status: "queued" }))).toBe("排队中 · A 账号信息");
		expect(refreshCurrentStep(makeRun({ phase: "account" }))).toBe(
			"A · 账号信息、贡献趋势与仓库清单",
		);
		expect(refreshCurrentStep(makeRun())).toBe("B · nocoo/web · 2 / 2");
		expect(refreshCurrentStep(makeRun({ completedRepos: 2 }))).toBe("B · 仓库 · 3 / 2");
		expect(refreshCurrentStep(makeRun({ phase: "account", status: "cancelled" }))).toBe("A 未完成");
		expect(refreshCurrentStep(makeRun({ phase: "done", status: "partial" }))).toBe(
			"部分完成 · 刷新结束",
		);

		expect(canCancelRefresh(null)).toBe(false);
		expect(canCancelRefresh(makeRun())).toBe(true);
		expect(canCancelRefresh(makeRun({ cancelRequested: true }))).toBe(false);
		expect(canCancelRefresh(makeRun({ status: "completed", phase: "done" }))).toBe(false);
	});

	it("preserves missing historical diagnostics without inventing complete status", () => {
		const historical = makeRun({ status: "partial", phase: "done", completedRepos: 2 });
		Reflect.deleteProperty(historical, "partialReasons");
		Reflect.deleteProperty(historical, "requestBreakdown");
		Reflect.deleteProperty(historical, "cancelRequested");
		expect(refreshHistoryRows([makeRun(), historical], NOW)[1]?.problems).toBe("未记录");
		expect(refreshAccountRow(historical, NOW).status).toBe("unknown");
		expect(refreshRepoRows(historical, NOW).every((row) => row.status === "unknown")).toBe(true);
		expect(refreshProgressOf(historical)).toMatchObject({ processed: 3, complete: 0, unknown: 3 });
		expect(refreshRequestRows(historical)[0]?.total).toBeNull();
		expect(refreshRequestRows(historical)[2]?.total).toBe(6);
		expect(refreshRequestNote(historical)).toContain("6 次请求");

		const half = makeRun();
		Reflect.deleteProperty(half.requestBreakdown, "b");
		expect(refreshRequestNote(half)).toContain("没有记录完整的 A/B 拆分");
		expect(refreshRequestNote(makeRun())).toBeNull();
	});

	it("derives account, repo, dimension, and progress states across active/terminal/cancelled runs", () => {
		expect(refreshProgressOf(makeRun())).toEqual({
			total: 3,
			processed: 2,
			complete: 2,
			partial: 0,
			unknown: 0,
			pending: 1,
			skipped: 0,
			percent: 67,
		});
		expect(
			refreshAccountRow(makeRun({ status: "queued", phase: "account", repos: [] })).status,
		).toBe("pending");
		expect(
			refreshAccountRow(makeRun({ status: "running", phase: "account", repos: [] })).status,
		).toBe("running");
		expect(refreshAccountRow(makeRun({ status: "failed", phase: "done", repos: [] })).status).toBe(
			"failed",
		);
		expect(
			refreshAccountRow(makeRun({ status: "cancelled", phase: "account", repos: [] })).status,
		).toBe("skipped");
		expect(
			refreshAccountRow(
				makeRun({
					status: "completed",
					phase: "done",
					repos: [],
					aReused: true,
				}),
			),
		).toMatchObject({ status: "complete", note: "复用当日账号数据，0 次上游请求" });

		const cancelledA = makeRun({
			status: "cancelled",
			phase: "account",
			repos: [],
			finishedAt: "2026-10-29T04:01:00Z",
			timings: {
				queuedAt: "2026-10-29T04:00:00Z",
				a: { startedAt: "2026-10-29T04:00:00Z", finishedAt: null, attempts: 1, reused: false },
				repos: [],
			},
		});
		expect(refreshAccountRow(cancelledA, NOW).status).toBe("interrupted");
		const settledA = makeRun({
			status: "cancelled",
			phase: "account",
			repos: [],
			finishedAt: "2026-10-29T04:01:00Z",
			timings: {
				queuedAt: "2026-10-29T04:00:00Z",
				a: {
					startedAt: "2026-10-29T04:00:00Z",
					finishedAt: "2026-10-29T04:00:30Z",
					attempts: 0,
					reused: true,
				},
				repos: [],
			},
		});
		expect(refreshAccountRow(settledA, NOW).status).toBe("complete");

		const terminal = makeRun({
			status: "failed",
			phase: "done",
			finishedAt: "2026-10-29T04:02:00Z",
			repos: ["nocoo/app", "nocoo/web", "nocoo/untouched"],
			partialReasons: [
				reason({ repo: null, codes: ["catalog:incomplete"] }),
				reason({ repo: "nocoo/app", codes: ["alerts:alerts_disabled", "actions:github_error"] }),
				reason({ repo: "nocoo/web", codes: ["github_unauthorized"] }),
			],
			timings: {
				queuedAt: "2026-10-29T04:00:00Z",
				a: { startedAt: "2026-10-29T04:00:00Z", finishedAt: null, attempts: 1, reused: false },
				repos: [
					{ repo: "nocoo/web", startedAt: "2026-10-29T04:01:00Z", finishedAt: null, attempts: 1 },
				],
			},
		});
		expect(refreshAccountRow(terminal, NOW)).toMatchObject({
			status: "partial",
			timing: { durationSeconds: 120, interrupted: true },
		});
		expect(refreshRepoRows(terminal, NOW).map((row) => row.status)).toEqual([
			"partial",
			"failed",
			"skipped",
		]);
		expect(
			refreshRepoRows(terminal, NOW)[0]?.dimensions.map((d) => [d.dimension, d.state]),
		).toEqual([
			["commits", "complete"],
			["issues", "complete"],
			["prs", "complete"],
			["actions", "partial"],
			["releases", "complete"],
			["alerts", "partial"],
		]);
		const cancelledB = { ...terminal, status: "cancelled" as const };
		expect(refreshRepoRows(cancelledB, NOW).map((row) => row.status)).toEqual([
			"partial",
			"interrupted",
			"skipped",
		]);
		const collectionReason = makeRun({
			completedRepos: 1,
			partialReasons: [reason({ repo: "nocoo/app", codes: ["collection:partial"] })],
		});
		expect(
			refreshRepoRows(collectionReason, NOW)[0]?.dimensions.every((d) => d.state === "partial"),
		).toBe(true);
		expect(refreshRepoRows(makeRun({ phase: "account", completedRepos: 0 }), NOW)[0]?.status).toBe(
			"pending",
		);
	});

	it("parses reasons, failure details, durations, timings, problem repos, and merges runs", () => {
		const reasons = refreshReasons(
			reason({
				codes: [
					"alerts:alerts_disabled",
					"actions:",
					"unknown_code",
					"dependencies:dependency_analysis_unavailable",
				],
				failures: [
					{
						dimension: "actions",
						code: "github_error",
						httpStatus: 502,
						graphqlType: "INTERNAL",
						graphqlPath: ["repository", "runs"],
					},
					{
						dimension: null,
						code: "network_error",
						httpStatus: null,
						graphqlType: null,
						graphqlPath: null,
					},
				],
			}),
		);
		expect(reasons[0]).toMatchObject({ dimension: "alerts", informational: true });
		expect(reasons[1]).toMatchObject({ dimension: "actions", code: "partial" });
		expect(reasons[3]).toMatchObject({ informational: true });
		expect(reasons.some((r) => r.code === "network_error")).toBe(true);
		expect(
			refreshFailureText({
				dimension: "actions",
				code: "github_error",
				httpStatus: 502,
				graphqlType: "INTERNAL",
				graphqlPath: ["repository", "runs"],
			}),
		).toBe("HTTP 502 · CI / Actions · GraphQL INTERNAL · repository.runs");
		expect(
			refreshFailureText({
				dimension: "custom",
				code: "x",
				httpStatus: null,
				graphqlType: null,
				graphqlPath: null,
			}),
		).toBe("custom");
		expect(
			refreshFailureText({
				dimension: null,
				code: "github_rate_limited",
				httpStatus: null,
				graphqlType: null,
				graphqlPath: null,
			}),
		).toBeTruthy();

		expect(formatRefreshDuration(null)).toBe("—");
		expect(formatRefreshDuration(45)).toBe("45 秒");
		expect(formatRefreshDuration(125)).toBe("2 分 5 秒");
		expect(formatRefreshDuration(3720)).toBe("1 小时 2 分钟");
		expect(refreshDuration(makeRun({ createdAt: "bad" }), NOW)).toBeNull();
		expect(refreshDurationLabel(makeRun(), NOW)).toBe("10 分 0 秒");
		expect(refreshStepTiming(null)).toBeNull();
		expect(
			refreshTimingRows(
				makeRun({
					finishedAt: "2026-10-29T04:05:00Z",
					timings: {
						queuedAt: "2026-10-29T03:59:00Z",
						a: {
							startedAt: "2026-10-29T04:00:10Z",
							finishedAt: "2026-10-29T04:01:00Z",
							attempts: 1,
							reused: false,
						},
						repos: [],
					},
				}),
				NOW,
			).map((r) => r.label),
		).toEqual(["开始", "最后响应", "A 开始", "结束", "耗时"]);

		expect(
			refreshProblemRepos(
				makeRun({
					partialReasons: [
						reason({ repo: "nocoo/app" }),
						reason({ repo: null }),
						reason({ repo: "nocoo/app" }),
					],
				}),
			),
		).toEqual(["账号", "nocoo/app"]);

		const older = makeRun({ id: "r1", updatedAt: "2026-10-29T04:01:00Z", completedRepos: 0 });
		const newer = makeRun({
			id: "r1",
			status: "completed",
			phase: "done",
			updatedAt: "2026-10-29T04:05:00Z",
			completedRepos: 2,
		});
		const extra = makeRun({ id: "r2" });
		expect(mergeRefreshRuns([older], null)).toEqual([older]);
		expect(mergeRefreshRuns([older], extra).map((r) => r.id)).toEqual(["r2", "r1"]);
		expect(mergeRefreshRuns([newer], older)[0]?.status).toBe("completed");
	});
});

describe("unified RefreshViewModel history and refreshAll", () => {
	it("loads history, merges fresher saved snapshots, handles errors and queues reloads", async () => {
		const live = makeRun({ id: "r1", status: "running", updatedAt: "2026-10-29T04:01:00Z" });
		const finished = makeRun({
			id: "r1",
			status: "completed",
			phase: "done",
			updatedAt: "2026-10-29T04:05:00Z",
		});
		const prev = makeRun({ id: "r0", status: "completed", phase: "done" });
		vi.mocked(apiGet).mockResolvedValueOnce({ items: [live], collectionAvailable: true });
		const model = new RefreshViewModel();
		await model.read();
		expect(model.getSnapshot().runs).toHaveLength(1);

		let resolveFirst: ((value: unknown) => void) | undefined;
		vi.mocked(apiGet)
			.mockImplementationOnce(
				(() =>
					new Promise<unknown>((resolve) => {
						resolveFirst = resolve;
					})) as typeof apiGet,
			)
			.mockResolvedValueOnce({ items: [finished, prev], collectionAvailable: true });
		const first = model.loadHistory();
		const queued = model.loadHistory();
		resolveFirst?.({ items: [live, prev], collectionAvailable: true });
		await Promise.all([first, queued]);
		await vi.waitFor(() => expect(model.getSnapshot().run?.status).toBe("completed"));
		expect(model.getSnapshot().runs.map((r) => r.id)).toEqual(["r1", "r0"]);

		vi.mocked(apiGet).mockRejectedValueOnce(new ApiError(500, "db_error", "boom"));
		await model.loadHistory();
		expect(model.getSnapshot().historyError).toContain("重试");

		vi.mocked(apiGet)
			.mockResolvedValueOnce({
				items: [makeRun({ accountId: "other" })],
				collectionAvailable: true,
			})
			.mockResolvedValueOnce({ accounts: [{ id: "other", is_active: true }] });
		await model.loadHistory();
		expect(model.getSnapshot().historyError).toContain("活动账号已变化");
		expect(model.getSnapshot().history).toEqual([]);
	});

	it("refreshAll avoids duplicate requests when idle and refreshes both when active", async () => {
		const model = new RefreshViewModel();
		vi.mocked(apiGet)
			.mockResolvedValueOnce({ items: [], collectionAvailable: true })
			.mockRejectedValueOnce(new ApiError(409, "snapshot_missing", "missing"));
		await model.refreshAll();
		expect(apiGet).toHaveBeenCalledTimes(2);

		vi.mocked(apiGet).mockReset();
		const running = makeRun({ id: "r1", status: "running" });
		vi.mocked(apiGet).mockResolvedValueOnce({ items: [running], collectionAvailable: true });
		await model.read();
		vi.mocked(apiGet).mockReset();
		vi.mocked(apiGet)
			.mockResolvedValueOnce(running)
			.mockResolvedValueOnce({ items: [running], collectionAvailable: true });
		await model.refreshAll();
		expect(apiGet).toHaveBeenCalledWith("refresh-runs/r1");
		expect(apiGet).toHaveBeenCalledWith("refresh-runs");
	});
});
