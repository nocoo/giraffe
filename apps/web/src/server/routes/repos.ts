import type { Context, Next } from "hono";
import { z } from "zod";
import type { AppVars, Env } from "../env";
import { getActiveAccount } from "../lib/db/accounts";
import { ApiError, jsonOk } from "../lib/errors";
import { ACCOUNT_ID_RE } from "../lib/id";
import { requireCatalogRepo } from "../lib/machine-observations";
import { assertMachineQuery, readJson } from "../lib/read-body";
import { readRepoAgentState, writeRepoAgentState } from "../lib/repo-agent-state";
import { readRepoMeta, writeRepoMeta } from "../lib/repo-meta";
import { starReason, writeStar } from "../lib/repo-stars";
import type { MachineVars } from "./machine";
import { repoParts, snapshotGet } from "./snapshots";

type Ctx = Context<{ Bindings: Env; Variables: AppVars }>;
type MachineCtx = Context<{ Bindings: Env; Variables: MachineVars }>;

const settingsInput = z
	.object({ account_id: z.string().regex(ACCOUNT_ID_RE), enabled: z.boolean(), reason: starReason })
	.strict();

export function setRepoStatistics(): never {
	throw new ApiError(410, "deprecated", "statistics settings are replaced by stars");
}

export async function setRepoStar(c: Ctx): Promise<Response> {
	const { owner, name } = repoParts(String(c.req.param("owner")), String(c.req.param("name")));
	const parsed = settingsInput.safeParse(await readJson(c.req.raw, 1024));
	if (!parsed.success) throw new ApiError(400, "validation_failed", "invalid repository settings");
	const db = c.get("db");
	const account = await getActiveAccount(db);
	if (!account) throw new ApiError(409, "account_missing", "no active account");
	if (account.id !== parsed.data.account_id)
		throw new ApiError(409, "account_conflict", "account changed");
	const repo = await requireCatalogRepo(db, account.id, `${owner}/${name}`);
	const item = await writeStar(
		db,
		account.id,
		repo,
		parsed.data.enabled,
		"owner",
		parsed.data.reason ?? null,
		new Date().toISOString(),
	);
	return jsonOk({
		account_id: account.id,
		name_with_owner: repo,
		starred: item.starred,
		star_source: item.source,
		star_updated_at: item.updated_at,
	});
}

export function repoGet(c: Ctx, suffix: string): Promise<Response> {
	const { owner, name } = repoParts(String(c.req.param("owner")), String(c.req.param("name")));
	return snapshotGet(c, `repo:${owner}/${name}:${suffix}`);
}

export async function privateNoStoreHeaders(c: Ctx, next: Next) {
	await next();
	c.header("Cache-Control", "private, no-store");
	c.header("Referrer-Policy", "no-referrer");
	c.header(
		"Vary",
		c.req.path.startsWith("/api/v1/") ? "Authorization" : "Cookie, Cf-Access-Jwt-Assertion",
	);
}

function repoParam(c: Pick<Ctx, "req">) {
	assertMachineQuery(c.req.query());
	const { owner, name } = repoParts(c.req.param("owner") ?? "", c.req.param("name") ?? "");
	return `${owner}/${name}`;
}

async function readSidecarBody(
	req: Request,
	maxBytes: number,
	message: string,
	allowTooLarge = false,
) {
	try {
		return await readJson(req, maxBytes);
	} catch (error) {
		if (error instanceof ApiError && error.code === "validation_failed")
			throw new ApiError(
				400,
				allowTooLarge && error.message === "body too large"
					? "payload_too_large"
					: "invalid_payload",
				message,
			);
		throw error;
	}
}

export async function browserRepoAgentState(c: Ctx) {
	const name = repoParam(c);
	const account = await getActiveAccount(c.get("db"));
	if (!account) throw new ApiError(409, "account_missing", "No active account");
	const state = await readRepoAgentState(c.get("db"), account.id, name);
	c.header("ETag", `"${state.revision ?? 0}"`);
	return c.json(state);
}

export async function machineRepoAgentState(c: MachineCtx) {
	if (c.req.method !== "GET" && c.req.method !== "PUT")
		throw new ApiError(405, "method_not_allowed", "Agent state supports GET and PUT");
	const name = repoParam(c);
	const principal = c.get("principal");
	const state =
		c.req.method === "GET"
			? await readRepoAgentState(c.get("db"), principal.accountId, name)
			: await writeRepoAgentState(
					c.get("db"),
					principal.accountId,
					name,
					await readSidecarBody(c.req.raw, 100_000, "Invalid agent state body", true),
					principal.id,
					c.req.header("If-Match"),
				);
	c.header("ETag", `"${state.revision ?? 0}"`);
	return c.json(state);
}

export async function browserRepoMeta(c: Ctx) {
	const name = repoParam(c);
	const account = await getActiveAccount(c.get("db"));
	if (!account) throw new ApiError(409, "account_missing", "No active account");
	return c.json(await readRepoMeta(c.get("db"), account.id, name));
}

export async function machineRepoMeta(c: MachineCtx) {
	if (c.req.method !== "GET" && c.req.method !== "PUT")
		throw new ApiError(405, "method_not_allowed", "Repository metadata supports GET and PUT");
	const name = repoParam(c);
	const account = c.get("principal").accountId;
	if (c.req.method === "GET") return c.json(await readRepoMeta(c.get("db"), account, name));
	return c.json(
		await writeRepoMeta(
			c.get("db"),
			account,
			name,
			await readSidecarBody(c.req.raw, 4096, "Invalid repository metadata body"),
		),
	);
}
