import { expect, it } from "bun:test";
import type { FactorySnapshot } from "../../lib/factory-types";
import { validFactoryRate } from "./snapshot-projection";

const now = Date.parse("2026-10-21T06:00:00Z");
const rate = {
	remaining: 100,
	resetAt: "2026-10-21T07:00:00Z",
	resource: "core",
	observedAt: "2026-10-21T05:59:00Z",
};

it("rejects invalid, expired, future, and undated rate observations", () => {
	const invalid: FactorySnapshot["rate"][] = [
		null,
		{ remaining: 100, resetAt: rate.resetAt, resource: "core" },
		{ ...rate, observedAt: "invalid" },
		{ ...rate, observedAt: "2026-10-21T08:00:00Z" },
		{ ...rate, remaining: -1 },
		{ ...rate, remaining: Number.NaN },
		{ ...rate, remaining: 1.5 },
		{ ...rate, resource: "" },
		{ ...rate, resetAt: null },
		{ ...rate, resetAt: "invalid" },
		{ ...rate, resetAt: "2026-10-21T06:00:00Z" },
	];
	for (const candidate of invalid) expect(validFactoryRate(candidate, now)).toBeNull();
	expect(validFactoryRate(undefined, now)).toBeNull();
	expect(validFactoryRate(rate, now)).toEqual(rate);
});
