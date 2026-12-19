import { afterEach, describe, expect, it, vi } from "bun:test";
import { loadAlerts, securityKpi } from "./alerts";
import { setActiveAccountId } from "./session";

describe("alerts and security viewmodel", () => {
	afterEach(() => {
		setActiveAccountId(null);
		vi.stubGlobal("fetch", () => {
			throw new Error("network denied in L1");
		});
	});

	it("loads alerts after session, maps snapshot_missing, and rethrows other errors", async () => {
		const accounts = () =>
			Response.json({ accounts: [{ id: "acc1", login: "o", is_active: true }] });
		vi.stubGlobal("fetch", async (input: RequestInfo | URL) =>
			String(input) === "/api/accounts"
				? accounts()
				: Response.json({
						account_id: "acc1",
						fetched_at: "t",
						truncated: false,
						unavailable: false,
						dependabot_open: 1,
						code_scanning_open: 0,
						items: [],
					}),
		);
		expect("missing" in (await loadAlerts())).toBe(false);
		vi.stubGlobal("fetch", async (input: RequestInfo | URL) =>
			String(input) === "/api/accounts"
				? accounts()
				: Response.json({ error: { code: "snapshot_missing", message: "n" } }, { status: 409 }),
		);
		expect(await loadAlerts()).toEqual({ missing: true });
		vi.stubGlobal("fetch", async (input: RequestInfo | URL) =>
			String(input) === "/api/accounts"
				? accounts()
				: Response.json({ error: { code: "github_error", message: "x" } }, { status: 502 }),
		);
		await expect(loadAlerts()).rejects.toMatchObject({ code: "github_error" });
	});

	it("renders feature-specific security KPIs without turning unavailable zero into zero", () => {
		const snapshot = {
			unavailable: false,
			truncated: false,
			dependabot_open: 0,
			code_scanning_open: null,
		};
		expect(securityKpi(snapshot, "dependabot")).toEqual({
			value: "0",
			subtitle: "旧快照：功能状态未知",
		});
		for (const status of ["available", "partial", "unavailable"] as const) {
			for (const reason_code of [null, "alerts_disabled", "code_scanning_disabled"] as const) {
				const features = {
					dependabot: { status, reason_code, reason: null },
					code_scanning: { status, reason_code, reason: null },
				};
				expect(securityKpi({ ...snapshot, features }, "dependabot")).toEqual({
					value: status === "available" ? "0" : "—",
					subtitle:
						status === "available"
							? "可用"
							: status === "partial"
								? "覆盖不完整"
								: reason_code === "alerts_disabled"
									? "仓库未开启 Dependabot 告警"
									: reason_code === "code_scanning_disabled"
										? "仓库未开启 Code scanning"
										: "不可用",
				});
			}
		}
	});
});
