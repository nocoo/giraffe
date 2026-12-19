import { CHART_COLORS } from "@nocoo/basalt/components/chart";
import { expect, it } from "bun:test";
import { categoryColor, chartColor, FLOW_COLORS } from "./chart-theme";

it("uses the Basalt candy cycle with stable named categories and safe fallback", () => {
	const colors = Array.from({ length: 10 }, (_, index) => chartColor(index));
	const palette = [...CHART_COLORS];
	palette[3] = "var(--color-giraffe-yellow)";
	expect(colors).toEqual([...palette, ...palette]);
	expect(chartColor(10)).toBe(colors[0] ?? "");
	expect(chartColor(-1)).toBe(colors[0] ?? "");
	expect(chartColor(Number.NaN)).toBe(colors[0] ?? "");
	expect(categoryColor(" TypeScript ")).toBe(categoryColor("typescript"));
	expect(categoryColor("TypeScript")).not.toBe(categoryColor("JavaScript"));
	expect(categoryColor("JavaScript")).toBe(chartColor(3));
	expect(FLOW_COLORS.opened as string).toBe(chartColor(3));
	expect(FLOW_COLORS.stock).toBe(chartColor(0));
	expect(FLOW_COLORS.muted).toBe(chartColor(4));
	expect(categoryColor("new-language")).toBe(categoryColor("NEW-LANGUAGE"));
	expect(categoryColor("未标记")).toBe(categoryColor(""));
});
