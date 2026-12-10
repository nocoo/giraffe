import { apiGet } from "../lib/api";
import { ApiError } from "../lib/error-ui";

export type AccountRow = {
	id: string;
	login: string;
	is_active: boolean;
};

let activeId: string | null = null;
let cacheGen = 0;
let sessionTick: Promise<string> | null = null;
const listeners = new Set<() => void>();

export function subscribeSession(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export function getActiveAccountId(): string | null {
	return activeId;
}

export function setActiveAccountId(id: string | null): void {
	if (activeId !== id) {
		cacheGen += 1;
		activeId = id;
		for (const listener of listeners) listener();
	}
}

export function cacheGeneration(): number {
	return cacheGen;
}

export async function ensureSession(): Promise<string> {
	if (sessionTick) {
		return sessionTick;
	}
	sessionTick = (async () => {
		const gen = cacheGen;
		const body = await apiGet<{ accounts: AccountRow[] }>("accounts");
		if (cacheGen !== gen) {
			if (activeId) {
				return activeId;
			}
			throw new ApiError(409, "account_missing", "no active account");
		}
		const active = body.accounts.find((row) => row.is_active);
		if (!active) {
			setActiveAccountId(null);
			throw new ApiError(409, "account_missing", "no active account");
		}
		setActiveAccountId(active.id);
		return active.id;
	})();
	try {
		return await sessionTick;
	} finally {
		sessionTick = null;
	}
}
