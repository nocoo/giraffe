import type { ApiScope } from "../../apps/web/src/lib/api-access";
import type { FactoryWindow } from "../../apps/web/src/lib/factory-types";
import type { Env } from "../../apps/web/src/server/env";
import { createApp } from "../../apps/web/src/server/index";
import { createApiToken } from "../../apps/web/src/server/lib/api-tokens";
import { createDb } from "../../apps/web/src/server/lib/db/d1";
import { encryptToken, parseKeyBytes } from "../../apps/web/src/server/lib/token-crypto";
import { savedObservationStmts } from "./refresh";
import { seedAccount, sqliteFixture } from "./sqlite";

export const TEST_KEY = "0".repeat(64);
export const TEST_ORIGIN = "https://giraffe.dev.hexly.ai";

export type ServerFixtureOptions = {
	accountId?: string;
	login?: string;
	withAccount?: boolean;
	isActive?: boolean;
	encryptPat?: string;
	scopes?: string;
	at?: string;
	repos?: Record<string, unknown>[];
	env?: Partial<Env>;
};

export async function createServerFixture(opts: ServerFixtureOptions = {}) {
	const raw = sqliteFixture();
	const accountId = opts.accountId ?? "a";
	const at = opts.at ?? "2026-10-22T00:00:00.000Z";
	const env = {
		DB: raw,
		ASSETS: { fetch: async () => new Response("app") },
		ENVIRONMENT: "development",
		GITHUB_API_BASE: "http://127.0.0.1:17046",
		TOKEN_ENCRYPTION_KEY_CURRENT: "1",
		TOKEN_ENCRYPTION_KEY_V1: TEST_KEY,
		...opts.env,
	} as unknown as Env;
	const db = createDb(raw);

	if (opts.withAccount !== false) {
		const ciphertext = opts.encryptPat
			? await encryptToken(opts.encryptPat, parseKeyBytes(TEST_KEY))
			: "encrypted";
		await seedAccount(raw, {
			id: accountId,
			login: opts.login ?? "owner",
			ciphertext,
			last4: opts.encryptPat ? opts.encryptPat.slice(-4) : "fake",
			scopes: opts.scopes ?? "repo",
			isActive: opts.isActive ?? true,
			at,
		});
	}

	const save = async (
		kind: string,
		payload: Record<string, unknown>,
		savedAt = at,
		window?: FactoryWindow,
		targetAccount = accountId,
	) => {
		await db.batch(await savedObservationStmts(db, targetAccount, kind, payload, savedAt, window));
	};

	if (opts.repos) await save("repos", { repos: opts.repos }, at);

	const mint = (scopes: ApiScope[], targetAccount = accountId, label = "test-token") =>
		createApiToken(db, {
			accountId: targetAccount,
			label,
			scopes,
			expiresInDays: 1,
			creator: "fixture@local",
		});

	const app = createApp();
	const call = (
		path: string,
		init?: { method?: string; body?: unknown; headers?: Record<string, string>; bearer?: string },
	) => {
		const method = init?.method ?? (init?.body === undefined ? "GET" : "POST");
		return app.request(
			`http://localhost${path.startsWith("/") ? path : `/api/${path}`}`,
			{
				method,
				headers: {
					origin: TEST_ORIGIN,
					"content-type": "application/json",
					...(init?.bearer ? { authorization: `Bearer ${init.bearer}` } : {}),
					...init?.headers,
				},
				...(init?.body === undefined ? {} : { body: JSON.stringify(init.body) }),
			},
			env,
		);
	};

	return { raw, db, env, app, accountId, save, mint, call };
}
