import { expect, it } from "bun:test";
import { type SecurityFeatures, securityCount, securityIncomplete } from "./security";

const unavailable: SecurityFeatures = {
	dependabot: { status: "unavailable", reason_code: "not_found", reason: "Unavailable" },
	code_scanning: { status: "unavailable", reason_code: "not_found", reason: "Unavailable" },
};
const available: SecurityFeatures = {
	dependabot: { status: "available", reason_code: null, reason: null },
	code_scanning: { status: "available", reason_code: null, reason: null },
};

it("never presents unavailable or unconfirmed zero as complete zero", () => {
	const snapshot = {
		unavailable: false,
		truncated: false,
		dependabot_open: 0,
		code_scanning_open: 1,
	};
	expect(securityCount({ ...snapshot, features: unavailable }, "code_scanning")).toBeNull();
	expect(securityCount({ ...snapshot, features: available }, "dependabot")).toBe(0);
	expect(securityCount({ ...snapshot, unavailable: true }, "dependabot")).toBeNull();
	expect(securityCount({ ...snapshot, truncated: true }, "dependabot")).toBeNull();
	expect(securityCount({ ...snapshot, unavailable: true }, "code_scanning")).toBe(1);
	expect(securityIncomplete(null)).toBe(true);
	expect(securityIncomplete({ unavailable: true })).toBe(true);
	expect(securityIncomplete({ truncated: true })).toBe(true);
	expect(securityIncomplete(snapshot)).toBe(false);
	expect(securityIncomplete({ ...snapshot, features: available })).toBe(false);
	expect(securityIncomplete({ ...snapshot, features: unavailable })).toBe(true);
});
