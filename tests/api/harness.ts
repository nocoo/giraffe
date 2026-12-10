import { createHash, randomBytes, randomUUID } from "node:crypto";
import { localD1Rows, quote } from "./local-d1";
import { savedRepositorySql, savedSnapshotSql } from "./saved-fixture";

export { localD1Rows, quote, savedRepositorySql, savedSnapshotSql };

export const E2E_BASE = process.env.GIRAFFE_E2E ?? "http://127.0.0.1:17045";
export const E2E_JWT = process.env.GIRAFFE_JWT ?? "";
export const E2E_ORIGIN = "https://giraffe.dev.hexly.ai";

export const randomAccountId = () => randomUUID().replaceAll("-", "").slice(0, 21);
export const randomBearer = () => `giraffe_${randomBytes(32).toString("base64url")}`;

export function insertAccountSql(
	account: string,
	login: string,
	now: string,
	active = false,
): string {
	return `INSERT INTO accounts(id,login,token_ciphertext,token_last4,is_active,created_at,updated_at) VALUES(${quote(account)},${quote(login)},'test-not-an-encrypted-pat','fake',${active ? 1 : 0},${quote(now)},${quote(now)});`;
}

export function mintTokenSql(
	account: string,
	rawToken: string,
	scopes: string[],
	suffix: string,
	now: string,
	opts: { label?: string; expiresAt?: string; createdAt?: string; revokedAt?: string | null } = {},
): string {
	const expiry = opts.expiresAt ?? new Date(Date.now() + 86_400_000).toISOString();
	const createdAt = opts.createdAt ?? now;
	const revokedAt = opts.revokedAt ? quote(opts.revokedAt) : "NULL";
	const hash = createHash("sha256").update(rawToken).digest("hex");
	return `INSERT INTO api_tokens(id,account_id,token_hash,label,scopes,creator,created_at,expires_at,revoked_at) VALUES(${quote(`${account}-${suffix}`)},${quote(account)},${quote(hash)},${quote(opts.label ?? "local api test")},${quote(JSON.stringify(scopes))},'local test',${quote(createdAt)},${quote(expiry)},${revokedAt});`;
}

export function browserApi(
	path: string,
	method = "GET",
	body?: unknown,
	headers: Record<string, string> = {},
) {
	return fetch(`${E2E_BASE}/api/${path}`, {
		method,
		headers: {
			origin: E2E_ORIGIN,
			"content-type": "application/json",
			...(E2E_JWT ? { "Cf-Access-Jwt-Assertion": E2E_JWT } : {}),
			...headers,
		},
		...(body === undefined ? {} : { body: JSON.stringify(body) }),
	});
}

export function machineApi(
	path: string,
	bearer: string | null,
	method = "GET",
	body?: unknown,
	headers: Record<string, string> = {},
) {
	return fetch(`${E2E_BASE}/api/${path}`, {
		method,
		headers: {
			...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
			"content-type": "application/json",
			...headers,
		},
		...(body === undefined ? {} : { body: JSON.stringify(body) }),
	});
}

export const githubHitCount = async () =>
	Number(
		await (
			await fetch("http://127.0.0.1:17046/_count", { headers: { connection: "close" } })
		).text(),
	);
export const resetGithubHitCount = async () => {
	await fetch("http://127.0.0.1:17046/_reset", { headers: { connection: "close" } });
};

export async function withActiveAccount<T>(account: string, fn: () => Promise<T>): Promise<T> {
	const prior = localD1Rows("SELECT id FROM accounts WHERE is_active=1")[0]?.id;
	localD1Rows(
		`UPDATE accounts SET is_active=0 WHERE is_active=1; UPDATE accounts SET is_active=1 WHERE id=${quote(account)};`,
	);
	try {
		return await fn();
	} finally {
		localD1Rows(
			`UPDATE accounts SET is_active=0 WHERE id=${quote(account)};${typeof prior === "string" ? `UPDATE accounts SET is_active=1 WHERE id=${quote(prior)};` : ""}`,
		);
	}
}
