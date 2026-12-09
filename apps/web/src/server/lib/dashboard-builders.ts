import type { Db } from "./db/d1";
import { snapshotFromRows } from "./db/snapshots";
import { ApiError } from "./errors";
import { projectCiObservation, readMachineAccountObservation } from "./machine-observations";
import { enrichRepoAgentStates } from "./repo-agent-state";
import { enrichRepoMeta } from "./repo-meta";
import {
	accountReadPlan,
	decodePublication,
	type PublicationPage,
	savedAccountPolicy,
} from "./saved-observation-read";
import type { AccountObservationResource } from "./saved-observation-statements";
import { assembleSnapshotGroups, latestSnapshotGroups } from "./snapshot-pages";
import {
	factoryFreshness,
	projectFactory,
	projectSnapshot,
	validFactoryRate,
} from "./snapshot-projection";
import type { SnapshotScope } from "./snapshot-scope";

function missing(status: number, code: string, message: string): never {
	throw new ApiError(status, code, message);
}

export async function buildBrowserFactory(db: Db, accountId: string, scope: SnapshotScope) {
	const plan = accountReadPlan(db, accountId, "factory", scope);
	const saved = plan.decode(await db.batch(plan.statements));
	const account = saved.account;
	if (!account) missing(409, "account_missing", "no active account");
	const policy = savedAccountPolicy(saved, scope);
	const snap = decodePublication(saved.sourcePages as PublicationPage[]);
	if (!snap) missing(409, "snapshot_missing", "no factory snapshot");
	const projected = projectFactory(snap, policy);
	const freshness = factoryFreshness(projected, policy);
	return {
		...projected,
		rate: validFactoryRate(snap.rate),
		fetched_at: freshness.latestAt ?? "",
		freshness,
		truncated:
			projected.truncated === true ||
			projected.inventory.complete !== true ||
			freshness.missing > 0,
		account_id: account.id,
	};
}

export async function buildBrowserCi(db: Db, accountId: string, scope: SnapshotScope) {
	const plan = accountReadPlan(db, accountId, "ci", scope);
	const saved = plan.decode(await db.batch(plan.statements));
	const account = saved.account;
	if (!account) missing(409, "account_missing", "no active account");
	const policy = savedAccountPolicy(saved, scope);
	return {
		...projectCiObservation(policy, latestSnapshotGroups(saved.ciPages)),
		account_id: account.id,
	};
}

export async function buildBrowserAccountSnapshot(
	db: Db,
	accountId: string,
	logical: "repos" | "issues" | "prs",
	scope: SnapshotScope,
	includeRemoved: boolean,
) {
	const plan = accountReadPlan(db, accountId, logical, scope);
	const saved = plan.decode(await db.batch(plan.statements));
	if (!saved.account) missing(409, "account_missing", "no active account");
	let snap = snapshotFromRows(logical, saved.sourcePages);
	if (!snap && scope === "all") missing(409, "snapshot_missing", `no snapshot for ${logical}`);
	let policy =
		logical === "repos"
			? savedAccountPolicy(saved, scope, snap, includeRemoved)
			: savedAccountPolicy(saved, scope);
	if (!snap && policy.empty) {
		const key = { repos: "repos", issues: "issues", prs: "pull_requests" }[logical];
		snap = { [key]: [], fetched_at: "", truncated: false };
		if (logical === "repos") policy = { ...policy, catalog: snap };
	}
	if (!snap) missing(409, "snapshot_missing", `no snapshot for ${logical}`);
	const projected = await projectSnapshot(db, saved.account.id, logical, snap, policy, () =>
		assembleSnapshotGroups(saved.repositoryPages),
	);
	const enriched =
		logical === "repos"
			? await enrichRepoMeta(
					db,
					saved.account.id,
					await enrichRepoAgentStates(db, saved.account.id, projected),
				)
			: projected;
	return {
		...enriched,
		account_id: saved.account.id,
	};
}

export async function buildMachineAccountObservation(
	db: Db,
	accountId: string,
	resource: AccountObservationResource,
	scope: SnapshotScope,
	includeRemoved: boolean,
) {
	const observation = await readMachineAccountObservation(
		db,
		accountId,
		resource,
		scope,
		includeRemoved,
	);
	if (resource !== "repos") return observation;
	const data = await enrichRepoMeta(
		db,
		accountId,
		await enrichRepoAgentStates(db, accountId, observation.data as Record<string, unknown>),
	);
	return { ...observation, data };
}
