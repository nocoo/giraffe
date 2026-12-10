import type { Context } from "hono";
import type { AppVars, Env } from "../env";
import { catalogInclude } from "../lib/catalog-read";
import {
	buildBrowserAccountSnapshot,
	buildBrowserCi,
	buildBrowserFactory,
} from "../lib/dashboard-builders";
import { accountObservationDataVersion } from "../lib/dashboard-data-version";
import { respondDashboardCached } from "../lib/dashboard-response-cache";
import { getActiveAccount } from "../lib/db/accounts";
import { readRepositorySnapshot, readSnapshot } from "../lib/db/snapshots";
import { ApiError, jsonOk } from "../lib/errors";
import type { AccountObservationResource } from "../lib/saved-read";
import { repoPolicy, scopedSnapshot } from "../lib/snapshot-projection";
import { snapshotScope } from "../lib/snapshot-scope";

const CACHED_RESOURCES = new Set<string>(["repos", "issues", "prs", "ci", "factory"]);

export async function snapshotGet(
	c: Context<{ Bindings: Env; Variables: AppVars }>,
	logical: string,
): Promise<Response> {
	const scope = snapshotScope(c.req.queries("scope"));
	const includeRemoved = logical === "repos" ? catalogInclude(c.req.queries()) : false;
	const db = c.get("db");
	const account = await getActiveAccount(db);
	if (!account) throw new ApiError(409, "account_missing", "no active account");

	if (CACHED_RESOURCES.has(logical)) {
		const resource = logical as AccountObservationResource;
		return respondDashboardCached(c, {
			machine: false,
			version: () => accountObservationDataVersion(db, account.id, resource, scope, includeRemoved),
			build: () =>
				resource === "factory"
					? buildBrowserFactory(db, account.id, scope)
					: resource === "ci"
						? buildBrowserCi(db, account.id, scope)
						: buildBrowserAccountSnapshot(db, account.id, resource, scope, includeRemoved),
		});
	}

	let snap = logical.startsWith("repo:")
		? ((await readRepositorySnapshot(db, account.id, logical))?.data ?? null)
		: await readSnapshot(db, account.id, logical);
	if (!snap && scope === "starred" && !logical.startsWith("repo:")) {
		const selection = await repoPolicy(db, account.id, undefined, scope);
		const key = (
			{
				alerts: "items",
				notifications: "notifications",
				insights: "insights",
			} as Record<string, string>
		)[logical];
		if (selection.empty && key) snap = { [key]: [], fetched_at: "", truncated: false };
	}
	if (!snap) throw new ApiError(409, "snapshot_missing", `no snapshot for ${logical}`);
	return jsonOk(
		{
			...(await scopedSnapshot(db, account.id, logical, snap, scope)),
			account_id: account.id,
		},
		200,
		{ "cache-control": "private, no-cache" },
		c.get("sourceTiming"),
	);
}

export function repoParts(owner: string, name: string): { owner: string; name: string } {
	const ok = /^[A-Za-z0-9_.-]+$/;
	if (
		!ok.test(owner) ||
		!ok.test(name) ||
		owner === "." ||
		owner === ".." ||
		name === "." ||
		name === ".."
	) {
		throw new ApiError(400, "validation_failed", "invalid repo");
	}
	return { owner, name };
}
