import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { factoryFixture } from "../../../../../tests/fixtures/factory-snapshot";
import { apiGet, apiPost } from "../lib/api";
import { ApiError } from "../lib/error-ui";
import {
	factoryError,
	formatFactoryCount,
	formatHours,
	formatObservedCount,
	formatRate,
	loadFactory,
	loadFactoryDetail,
} from "./factory";
import { setActiveAccountId } from "./session";

vi.mock("../lib/api", () => ({ apiGet: vi.fn(), apiPost: vi.fn() }));
const snap = factoryFixture();
beforeEach(() => {
	setActiveAccountId(snap.account_id);
	vi.mocked(apiGet).mockImplementation((async (resource: string) =>
		resource === "accounts"
			? { accounts: [{ id: snap.account_id, login: "nocoo", is_active: true }] }
			: snap) as typeof apiGet);
	vi.mocked(apiPost).mockResolvedValue(snap);
});
afterEach(() => {
	vi.clearAllMocks();
	setActiveAccountId(null);
});
describe("factory account-bound data operations", () => {
	it("loads snapshots without triggering a refresh", async () => {
		expect(await loadFactory()).toEqual(snap as Awaited<ReturnType<typeof loadFactory>>);
		expect(await loadFactory()).toEqual(snap as Awaited<ReturnType<typeof loadFactory>>);
		expect(apiPost).not.toHaveBeenCalled();
	});
	it("reads the starred scope by default and keeps the explicit all scope", async () => {
		await loadFactory();
		expect(apiGet).toHaveBeenLastCalledWith("factory?scope=starred");
		await loadFactory("all");
		expect(apiGet).toHaveBeenLastCalledWith("factory?scope=all");
	});
	it("loads filtered detail and ignores a late response after switching accounts", async () => {
		await loadFactoryDetail("nocoo/app", "prs");
		expect(apiGet).toHaveBeenCalledWith(
			"factory/repos/nocoo/app/prs?page=1&state=&day=&scope=starred",
		);
		await loadFactoryDetail("nocoo/app", "commits", 2, "open", "2026-09-01");
		expect(apiGet).toHaveBeenCalledWith(
			"factory/repos/nocoo/app/commits?page=2&state=open&day=2026-09-01&scope=starred",
		);
		vi.mocked(apiGet).mockImplementation((async (resource: string) => {
			if (resource === "accounts") return { accounts: [{ id: snap.account_id, is_active: true }] };
			return { ...snap, account_id: "other" };
		}) as typeof apiGet);
		expect(await loadFactoryDetail("nocoo/app", "prs")).toBeNull();
		vi.mocked(apiGet).mockImplementation((async (resource: string) => {
			if (resource === "accounts") return { accounts: [{ id: snap.account_id, is_active: true }] };
			setActiveAccountId("other");
			return snap;
		}) as typeof apiGet);
		expect(await loadFactoryDetail("nocoo/app", "prs")).toBeNull();
	});
	it("explains recoverable errors without exposing upstream messages", () => {
		for (const code of [
			"github_rate_limited",
			"account_conflict",
			"account_missing",
			"github_unauthorized",
			"internal_error",
		] as const)
			expect(factoryError(new ApiError(503, code, "secret"))).not.toContain("secret");
		expect(factoryError(new Error("secret"))).not.toContain("secret");
		expect(factoryError(new Error("secret"))).not.toContain("刷新进度");
	});
	it("formats zero, unavailable, durations consistently", () => {
		expect(formatFactoryCount(15000)).toBe("15,000");
		expect(formatObservedCount(5000, false)).toBe("≥ 5,000");
		expect(formatObservedCount(0, true)).toBe("0");
		expect(formatHours(null)).toBe("—");
		expect(formatHours(1.25)).toBe("1.3 h");
		expect(formatHours(48)).toBe("2.0 d");
		expect(formatRate(null)).toBe("—");
		expect(formatRate(0)).toBe("0.0%");
	});
});
