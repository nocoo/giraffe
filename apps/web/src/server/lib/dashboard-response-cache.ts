import type { Context } from "hono";
import type { AppVars, Env } from "../env";
import { readActivity } from "./activity-store";
import { activityDataVersion } from "./dashboard-data-version";
import { jsonOk } from "./errors";
import type { SourceTiming } from "./source-timing";

async function digestVersion(version: string): Promise<string> {
	const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(version));
	return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function etagFromDataVersion(version: string): Promise<string> {
	return `"${await digestVersion(version)}"`;
}

function exactIfNoneMatch(header: string | undefined, etag: string): boolean {
	if (!header) return false;
	const strong = etag.startsWith('"') ? etag : `"${etag}"`;
	return header
		.split(",")
		.map((value) => value.trim())
		.some((tag) => tag === strong || tag === `W/${strong}`);
}

export function ifNoneMatchSatisfied(header: string | undefined, etag: string): boolean {
	if (!header) return false;
	if (
		header
			.split(",")
			.map((value) => value.trim())
			.includes("*")
	)
		return true;
	return exactIfNoneMatch(header, etag);
}

export function dashboardCacheControl(status: number): string {
	return status >= 400 ? "private, no-store" : "private, no-cache";
}

export function dashboardVary(machine: boolean): string {
	return machine ? "Authorization" : "Cookie, Cf-Access-Jwt-Assertion";
}

export function dashboardPrivateHeaders(status: number, machine: boolean): Record<string, string> {
	return {
		"cache-control": dashboardCacheControl(status),
		"referrer-policy": "no-referrer",
		vary: dashboardVary(machine),
	};
}

type RespondOptions = {
	machine: boolean;
	version: () => Promise<string>;
	build: () => Promise<unknown>;
	timing?: SourceTiming;
};

export async function respondDashboardCached<Variables extends AppVars>(
	c: Context<{ Bindings: Env; Variables: Variables }>,
	options: RespondOptions,
): Promise<Response> {
	const timing = options.timing ?? c.get("sourceTiming");
	const etag = await etagFromDataVersion(
		`${options.machine ? "machine" : "browser"}:${await options.version()}`,
	);
	const ifNoneMatch = c.req.header("If-None-Match");
	const headers = dashboardPrivateHeaders(200, options.machine);

	if (exactIfNoneMatch(ifNoneMatch, etag)) {
		return new Response(null, { status: 304, headers: { ...headers, etag } });
	}

	const body = await options.build();
	if (ifNoneMatchSatisfied(ifNoneMatch, etag)) {
		return new Response(null, { status: 304, headers: { ...headers, etag } });
	}
	return jsonOk(body, 200, { ...headers, etag }, timing);
}

export async function respondActivityDashboardCached<Variables extends AppVars>(
	c: Context<{ Bindings: Env; Variables: Variables }>,
	options: {
		accountId: string;
		query: Record<string, string[]>;
		queryKey: string;
		machine: boolean;
	},
): Promise<Response> {
	const db = c.get("db");
	return respondDashboardCached(c, {
		machine: options.machine,
		version: () => activityDataVersion(db, options.accountId, options.queryKey),
		build: () => readActivity(db, options.accountId, options.query),
	});
}
