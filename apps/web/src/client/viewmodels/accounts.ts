import { apiDelete, apiGet, apiPost } from "../lib/api";
import { ApiError, type ErrorCode } from "../lib/error-ui";
import { getActiveAccountId, setActiveAccountId } from "./session";

export type MeIdentity = {
	email: string;
	name: string;
	avatar: string | null;
};

export const displayName = (me: MeIdentity): string => (me.name.trim() === "" ? me.email : me.name);

export const loadMe = (): Promise<MeIdentity> => apiGet<MeIdentity>("me");

export type PublicAccount = {
	id: string;
	login: string;
	avatar_url: string;
	token_last4: string;
	scopes: string;
	capabilities: Record<string, boolean>;
	is_active: boolean;
};

const FIELD_ERRORS: Partial<Record<ErrorCode, string>> = {
	github_unauthorized: "令牌无效",
	db_error: "保存失败",
	encryption_misconfigured: "加密未配置",
};

export function accountFieldError(err: unknown): string | null {
	if (!(err instanceof ApiError)) return null;
	if (err.code === "scopes_missing" || err.code === "validation_failed") return err.message;
	return FIELD_ERRORS[err.code] ?? null;
}

export async function loadAccounts(): Promise<PublicAccount[]> {
	return (await apiGet<{ accounts: PublicAccount[] }>("accounts")).accounts;
}

export async function createAccount(token: string): Promise<PublicAccount> {
	const account = await apiPost<PublicAccount>("accounts", { token });
	if (account.is_active) setActiveAccountId(account.id);
	return account;
}

export async function activateAccount(id: string): Promise<void> {
	await apiPost(`accounts/${id}/activate`);
	setActiveAccountId(id);
}

export async function deleteAccount(id: string): Promise<void> {
	await apiDelete(`accounts/${id}`);
	if (getActiveAccountId() === id) setActiveAccountId(null);
}
