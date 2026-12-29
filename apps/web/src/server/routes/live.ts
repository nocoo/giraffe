import { APP_VERSION } from "../../lib/version";
import { type Env, envMode } from "../env";
import type { Db } from "../lib/db/d1";
import { jsonOk } from "../lib/errors";

const LIVE_TIMEOUT_MS = 2_000;

// Limits handler wait time against a shared deadline; does not cancel in-flight D1 queries.
async function withDeadline<T>(promise: Promise<T>, deadline: number): Promise<T> {
	const remaining = deadline - Date.now();
	if (remaining <= 0) throw new Error("live_timeout");
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			promise,
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error("live_timeout")), remaining);
			}),
		]);
	} finally {
		if (timer !== undefined) clearTimeout(timer);
	}
}

export async function liveResponse(
	env: Env,
	db?: Db,
	timeoutMs = LIVE_TIMEOUT_MS,
): Promise<Response> {
	const deadline = Date.now() + timeoutMs;
	let connected = false;
	if (!db) {
		console.error("live_check_missing_binding", "DB");
	} else {
		try {
			const row = await withDeadline(
				db.prepare("SELECT 1 AS ok").first<{ ok: number }>(),
				deadline,
			);
			if (row?.ok !== 1) throw new Error("unexpected_result");
			connected = true;
		} catch (err) {
			console.error("live_check_db_failed", err instanceof Error ? err.message : String(err));
		}
	}
	const environment = envMode(env.ENVIRONMENT);
	let marker: string | null = null;
	if (connected && db && environment !== "production") {
		try {
			const row = await withDeadline(
				db.prepare("SELECT value FROM _test_marker WHERE key = ?").bind("env").first<{
					value: string;
				}>(),
				deadline,
			);
			if (row?.value === "test") {
				marker = "test";
			}
		} catch {
			marker = null;
		}
	}
	return jsonOk(
		{
			status: connected ? "ok" : "down",
			name: "giraffe",
			version: APP_VERSION,
			environment,
			d1_marker: marker,
			database: { connected },
			checks: { db: connected ? "ok" : "error" },
		},
		connected ? 200 : 503,
		{
			"cache-control": "no-store",
			"x-content-type-options": "nosniff",
			"x-robots-tag": "noindex",
		},
	);
}
