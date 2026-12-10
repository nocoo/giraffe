import { type SecurityFeatures, type SecuritySnapshot, securityCount } from "../../lib/security";
import type { SnapshotFreshness } from "../../lib/snapshot-freshness";
import { formatCount } from "../lib/format";
import { getRepositoryScope, scopedResource } from "./scope";
import { loadKind } from "./snapshot";

export type AlertItem = {
	name_with_owner: string;
	source: string;
	severity: string;
	summary: string;
	url: string;
};

export type AlertsSnapshot = SecuritySnapshot & {
	freshness?: SnapshotFreshness;
	account_id: string;
	fetched_at: string;
	items: AlertItem[];
};

export const loadAlerts = (
	scope = getRepositoryScope(),
): Promise<AlertsSnapshot | { missing: true }> =>
	loadKind<AlertsSnapshot>(scopedResource("alerts", scope));

const DISABLED_REASONS: Record<string, string> = {
	alerts_disabled: "仓库未开启 Dependabot 告警",
	code_scanning_disabled: "仓库未开启 Code scanning",
};

export function securityKpi(snapshot: SecuritySnapshot, feature: keyof SecurityFeatures) {
	const count = securityCount(snapshot, feature);
	const coverage = snapshot.features?.[feature];
	const subtitle = !coverage
		? "旧快照：功能状态未知"
		: coverage.status === "available"
			? "可用"
			: coverage.status === "partial"
				? "覆盖不完整"
				: (coverage.reason_code && DISABLED_REASONS[coverage.reason_code]) || "不可用";
	return { value: count === null ? "—" : formatCount(count), subtitle };
}
