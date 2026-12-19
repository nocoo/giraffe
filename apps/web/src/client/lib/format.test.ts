import { describe, expect, it } from "bun:test";
import {
	candyClass,
	churnFilled,
	conclusionBadgeVariant,
	daysBetween,
	formatConclusion,
	formatCount,
	formatDate,
	formatDayRange,
	formatDays,
	formatExpiryCountdown,
	formatHealth,
	formatPreciseDate,
	formatReview,
	formatRunStatus,
	formatTimeAgo,
	formatVisibility,
	freshnessFilled,
	freshnessTone,
	healthBadgeVariant,
	initials,
	maxCount,
	meterFilled,
	reasonBadgeVariant,
	reviewBadgeVariant,
	severityBadgeVariant,
	sourceBadgeVariant,
	takeChips,
	visibilityBadgeVariant,
} from "./format";

describe("format", () => {
	it("formats localized timestamps, ranges, and elapsed durations", () => {
		const at = "2026-09-17T22:55:37.000Z";
		const base = Date.parse(at);
		expect(formatDate("2026-09-16T20:01:12Z")).toBe("2026-09-17 04:01");
		expect(formatDate("2026-09-28T11:31:35Z", "America/Los_Angeles")).toBe("2026-09-28 04:31");
		expect(formatDate(null)).toBe("—");
		expect(formatDate("invalid")).toBe("—");
		expect(formatDayRange("2026-09-10", "2026-09-10", "Asia/Shanghai")).toBe(
			"2026-09-10 00:00 → 2026-09-11 00:00 (Asia/Shanghai)",
		);
		expect(formatDayRange("2026-09-10")).toBe("2026-09-10 00:00 → 2026-09-11 00:00 (UTC)");
		expect(formatDayRange("invalid")).toBe("—");
		expect(formatPreciseDate(at, "Asia/Shanghai")).toBe("2026年9月18日 06:55:37");
		expect(formatPreciseDate(at, "UTC")).toBe("2026年9月17日 22:55:37");
		for (const bad of [null, undefined, "", "not-a-date"]) {
			expect(formatPreciseDate(bad)).toBe("时间未知");
			expect(formatTimeAgo(bad, base)).toBe("时间未知");
		}
		expect(formatTimeAgo(at, Number.NaN)).toBe("时间未知");
		expect(
			[0, 1000, 60_000, 3_600_000, 90_061_000].map((ms) => formatTimeAgo(at, base + ms)),
		).toEqual(["0 秒前", "1 秒前", "1 分 0 秒前", "1 小时 0 分 0 秒前", "1 天 1 小时 1 分 1 秒前"]);
		expect(formatTimeAgo(at, base - 5000)).toBe("5 秒后（晚于本机时间）");
		expect(
			[5000, 61_000, 3_661_000, 90_061_000].map((ms) => formatTimeAgo(at, base + ms, true)),
		).toEqual(["刚刚", "1 分前", "1 小时前", "1 天前"]);
		expect(formatTimeAgo(at, base - 5000, true)).toBe("5 秒后（晚于本机时间）");
	});

	it("maps labels, badge tones, meters, and expiry countdowns", () => {
		expect(formatCount(1200)).toBe("1,200");
		expect(formatDays(3)).toBe("3 天");
		expect([initials(""), initials("  "), initials("dev"), initials("Zheng Li")]).toEqual([
			"?",
			"?",
			"DE",
			"ZL",
		]);
		expect(candyClass("green")).toContain("--basalt-accent-4");
		expect(candyClass("gray")).toContain("text-basalt-foreground");
		const cases: [unknown, unknown][] = [
			[formatHealth("strong"), "健康"],
			[formatHealth("watch"), "观察"],
			[formatHealth("risky"), "风险"],
			[healthBadgeVariant("strong"), "green"],
			[healthBadgeVariant("watch"), "amber"],
			[healthBadgeVariant("risky"), "red"],
			[formatVisibility("private"), "私有"],
			[formatVisibility("PUBLIC"), "公开"],
			[formatVisibility("internal"), "internal"],
			[visibilityBadgeVariant("public"), "blue"],
			[visibilityBadgeVariant("PRIVATE"), "purple"],
			[visibilityBadgeVariant("internal"), "gray"],
			[severityBadgeVariant("critical"), "red"],
			[severityBadgeVariant("medium"), "orange"],
			[severityBadgeVariant("low"), "teal"],
			[severityBadgeVariant("other"), "gray"],
			[formatReview(null), "—"],
			[formatReview("APPROVED"), "已批准"],
			[formatReview("CHANGES_REQUESTED"), "需修改"],
			[formatReview("REVIEW_REQUIRED"), "待审查"],
			[formatReview("OTHER"), "OTHER"],
			[reviewBadgeVariant("APPROVED"), "green"],
			[reviewBadgeVariant("CHANGES_REQUESTED"), "rose"],
			[reviewBadgeVariant("REVIEW_REQUIRED"), "amber"],
			[reviewBadgeVariant(null), "gray"],
			[formatRunStatus("completed"), "完成"],
			[formatRunStatus("in_progress"), "进行中"],
			[formatRunStatus("queued"), "排队"],
			[formatRunStatus("waiting"), "waiting"],
			[formatConclusion("success"), "成功"],
			[formatConclusion("failure"), "失败"],
			[formatConclusion("cancelled"), "取消"],
			[formatConclusion("skipped"), "跳过"],
			[formatConclusion("timed_out"), "timed_out"],
			[formatConclusion(null), "—"],
			[conclusionBadgeVariant("success"), "green"],
			[conclusionBadgeVariant("failure"), "red"],
			[conclusionBadgeVariant(null), "gray"],
			[reasonBadgeVariant("mention"), "purple"],
			[reasonBadgeVariant("assign"), "sky"],
			[reasonBadgeVariant("comment"), "teal"],
			[reasonBadgeVariant("author"), "amber"],
			[reasonBadgeVariant("security_alert"), "red"],
			[reasonBadgeVariant("subscribed"), "gray"],
			[sourceBadgeVariant("dependabot"), "teal"],
			[sourceBadgeVariant("code_scanning"), "blue"],
			[sourceBadgeVariant("secret_scanning"), "purple"],
			[sourceBadgeVariant("other"), "gray"],
		];
		for (const [actual, expected] of cases) expect(actual).toBe(expected);

		expect(takeChips(["a", "b"], 2)).toEqual({ shown: ["a", "b"], extra: 0 });
		expect(takeChips(["a", "b", "c"], 2)).toEqual({ shown: ["a", "b"], extra: 1 });
		expect(daysBetween("2026-09-10T00:00:00.000Z", "2026-09-01T00:00:00.000Z")).toBe(9);
		expect(daysBetween("2026-09-01T00:00:00.000Z", "2026-09-10T00:00:00.000Z")).toBe(0);
		expect(daysBetween("t", null)).toBe(9999);
		expect(daysBetween("t", "nope")).toBe(9999);
		expect([
			meterFilled(0, 10),
			meterFilled(5, 0),
			meterFilled(10, 10),
			meterFilled(1, 100),
		]).toEqual([0, 0, 8, 1]);
		expect([3, 20, 40, 100].map(freshnessFilled)).toEqual([8, 5, 3, 1]);
		expect([3, 20, 40, 100].map(freshnessTone)).toEqual([
			"bg-basalt-chart-5",
			"bg-basalt-chart-5/75",
			"bg-basalt-chart-5/50",
			"bg-basalt-chart-5/25",
		]);
		expect([maxCount([1, 8, 3]), maxCount([])]).toEqual([8, 0]);
		expect(churnFilled(0, 0)).toEqual({ adds: 0, dels: 0 });
		expect(churnFilled(8, 0)).toEqual({ adds: 8, dels: 0 });
		expect(churnFilled(1, 1)).toEqual({ adds: 4, dels: 4 });

		const now = Date.parse("2026-12-08T13:00:00.000Z");
		expect(formatExpiryCountdown("2027-01-07T13:00:00.000Z", now)).toEqual({
			label: "还有 30 天到期",
			expired: false,
			days: 30,
		});
		expect(formatExpiryCountdown("2026-12-09T12:59:59.000Z", now)).toEqual({
			label: "还有 1 天到期",
			expired: false,
			days: 1,
		});
		expect(formatExpiryCountdown("2026-12-08T13:00:00.000Z", now)).toEqual({
			label: "已过期",
			expired: true,
			days: 0,
		});
		for (const bad of [null, undefined, "", "invalid"])
			expect(formatExpiryCountdown(bad, now)).toEqual({
				label: "到期时间未知",
				expired: false,
				days: null,
			});
		expect(formatExpiryCountdown("2026-12-09T00:00:00.000Z", Number.NaN)).toEqual({
			label: "到期时间未知",
			expired: false,
			days: null,
		});
	});
});
