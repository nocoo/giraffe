import type { UnavailableReasonCode } from "./factory-types";

export type SecurityFeature = {
	status: "available" | "unavailable" | "partial";
	reason_code: UnavailableReasonCode | null;
	reason: string | null;
};
export type SecurityFeatures = Record<"dependabot" | "code_scanning", SecurityFeature>;
export type SecuritySnapshot = {
	features?: SecurityFeatures;
	unavailable: boolean;
	truncated: boolean;
	dependabot_open: number | null;
	code_scanning_open: number | null;
};

export function securitySnapshot(snapshot: Record<string, unknown>) {
	const features = snapshot.features as SecurityFeatures | undefined;
	if (snapshot.truncated !== true || !features) return snapshot;
	return {
		...snapshot,
		features: Object.fromEntries(
			Object.entries(features).map(([name, feature]) => [
				name,
				{ ...feature, status: feature.status === "available" ? "partial" : feature.status },
			]),
		),
	};
}

export function securityCount(snapshot: SecuritySnapshot, feature: keyof SecurityFeatures) {
	const coverage = snapshot.features?.[feature];
	const count = snapshot[`${feature}_open`];
	if (coverage?.status === "unavailable") return null;
	if (coverage?.status === "available") return count;
	if ((coverage?.status === "partial" || snapshot.unavailable || snapshot.truncated) && !count)
		return null;
	return count;
}

export function securityIncomplete(snapshot: Record<string, unknown> | null) {
	const features = snapshot?.features as SecurityFeatures | undefined;
	return (
		!snapshot ||
		snapshot.unavailable === true ||
		snapshot.truncated === true ||
		(features !== undefined &&
			Object.values(features).some((feature) => feature.status !== "available"))
	);
}
