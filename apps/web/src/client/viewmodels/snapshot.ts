import { apiGet } from "../lib/api";
import { ApiError } from "../lib/error-ui";
import { ensureSession, getActiveAccountId } from "./session";

export async function fetchKindAs<T extends { account_id: string }>(
	resource: string,
	stamp: string,
): Promise<T | { missing: true }> {
	if (getActiveAccountId() !== stamp) return { missing: true };
	try {
		const body = await apiGet<T>(resource);
		if (getActiveAccountId() !== stamp) return { missing: true };
		if (body.account_id !== stamp) {
			await ensureSession();
			return { missing: true };
		}
		return body;
	} catch (err) {
		if (err instanceof ApiError && err.code === "snapshot_missing") return { missing: true };
		throw err;
	}
}

export async function loadKind<T extends { account_id: string }>(
	resource: string,
): Promise<T | { missing: true }> {
	// Navigation reads the latest saved data; GET never starts collection.
	return fetchKindAs<T>(resource, await ensureSession());
}

export function filterAndSort<T>(
	rows: T[],
	query: string,
	haystack: (row: T) => string,
	compare: (a: T, b: T) => number,
): T[] {
	const q = query.trim().toLowerCase();
	const matched = q ? rows.filter((row) => haystack(row).toLowerCase().includes(q)) : [...rows];
	return matched.sort(compare);
}
