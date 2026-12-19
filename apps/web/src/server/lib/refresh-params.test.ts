import { describe, expect, it } from "bun:test";
import { parseRefreshParams, refreshDays } from "./refresh-params";

const now = new Date("2026-10-28T19:00:00.000Z");
describe("unified refresh calendar parameters", () => {
	it("defaults to the previous Shanghai calendar day and every supported dimension", () => {
		const params = parseRefreshParams({}, now);
		expect(params).toEqual({
			since: "2026-10-28",
			until: "2026-10-28",
			timezone: "Asia/Shanghai",
			dimensions: ["commits", "issues", "prs", "actions", "releases", "alerts"],
			force: false,
		});
		expect(refreshDays(params)).toEqual([
			{ date: "2026-10-28", since: "2026-10-27T16:00:00.000Z", until: "2026-10-28T16:00:00.000Z" },
		]);
	});
	it("uses real DST boundaries instead of adding 24 hours", () => {
		const params = parseRefreshParams(
			{
				since: "2026-03-08",
				until: "2026-03-09",
				timezone: "America/New_York",
				dimensions: ["commits"],
				force: true,
				repo: "octo/Hello",
			},
			now,
		);
		expect(refreshDays(params)).toEqual([
			{ date: "2026-03-08", since: "2026-03-08T05:00:00.000Z", until: "2026-03-09T04:00:00.000Z" },
			{ date: "2026-03-09", since: "2026-03-09T04:00:00.000Z", until: "2026-03-10T04:00:00.000Z" },
		]);
		expect(params.repo).toBe("octo/Hello");
	});
	it("expands a 90-day lookback into closed Shanghai calendar days", () => {
		const params = parseRefreshParams({ lookbackDays: 90 }, now);
		expect(params).toMatchObject({
			lookbackDays: 90,
			since: "2026-07-31",
			until: "2026-10-28",
			timezone: "Asia/Shanghai",
			force: false,
		});
		const days = refreshDays(params);
		expect(days).toHaveLength(90);
		expect(days[0]).toEqual({
			date: "2026-07-31",
			since: "2026-07-30T16:00:00.000Z",
			until: "2026-07-31T16:00:00.000Z",
		});
		expect(days.at(-1)?.until).toBe("2026-10-28T16:00:00.000Z");
	});
	it("anchors lookback at Shanghai midnight and handles leap days", () => {
		const before = parseRefreshParams({ lookbackDays: 1 }, new Date("2024-02-29T15:59:59Z"));
		const after = parseRefreshParams(
			{ lookbackDays: 2, timezone: "Asia/Shanghai", dimensions: ["alerts"], force: true },
			new Date("2024-02-29T16:00:00Z"),
		);
		expect(before).toMatchObject({ since: "2024-02-28", until: "2024-02-28" });
		expect(after).toMatchObject({
			since: "2024-02-28",
			until: "2024-02-29",
			dimensions: ["alerts"],
			force: true,
		});
	});
	for (const value of [
		null,
		[],
		{ mode: "deep" },
		{ requestKey: "client-retry" },
		{ force: "yes" },
		{ repo: "bad" },
		{ repo: "../repo" },
		{ timezone: "bad/zone" },
		{ dimensions: [] },
		{ dimensions: ["dependencies"] },
		{ dimensions: ["prs", "prs"] },
		{ since: "2026-02-30" },
		{ since: "2026-10-28", until: "2026-10-27" },
		{ until: "2026-10-29" },
		{ since: "2026-01-01", until: "2026-02-01" },
		{ lookbackDays: 0 },
		{ lookbackDays: 91 },
		{ lookbackDays: -1 },
		{ lookbackDays: 1.5 },
		{ lookbackDays: "90" },
		{ lookbackDays: null },
		{ lookbackDays: 90, since: "2026-10-01" },
		{ lookbackDays: 90, until: "2026-10-28" },
		{ lookbackDays: 90, repo: "octo/hello" },
		{ lookbackDays: 90, timezone: "UTC" },
	]) {
		it(`rejects unsupported or unsafe parameters ${JSON.stringify(value)}`, () => {
			expect(() => parseRefreshParams(value, now)).toThrow();
		});
	}
	it("accepts a 31-day closed window and UTC", () => {
		const params = parseRefreshParams(
			{ since: "2026-08-01", until: "2026-08-31", timezone: "UTC" },
			now,
		);
		expect(refreshDays(params)).toHaveLength(31);
		expect(refreshDays(params)[0]?.since).toBe("2026-08-01T00:00:00.000Z");
	});
});
