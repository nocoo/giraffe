import type { SnapshotFreshness } from "../../lib/snapshot-freshness";
import { apiPost } from "../lib/api";
import { ApiError } from "../lib/error-ui";
import { getRepositoryScope, scopedResource } from "./scope";
import { ensureSession } from "./session";
import { loadKind } from "./snapshot";

export type NotificationRow = {
	id: string;
	unread: boolean;
	reason: string;
	updated_at: string;
	title: string;
	url: string;
	name_with_owner: string;
};

export type NotificationsSnapshot = {
	freshness?: SnapshotFreshness;
	account_id: string;
	fetched_at: string;
	truncated: boolean;
	notifications: NotificationRow[];
};

export const loadInbox = (
	scope = getRepositoryScope(),
): Promise<NotificationsSnapshot | { missing: true }> =>
	loadKind<NotificationsSnapshot>(scopedResource("notifications", scope));

async function postRead(
	path: string,
	body: Record<string, string>,
	scope: ReturnType<typeof getRepositoryScope>,
): Promise<NotificationsSnapshot> {
	try {
		return await apiPost<NotificationsSnapshot>(scopedResource(path, scope), body);
	} catch (err) {
		if (err instanceof ApiError && err.code === "account_conflict") await ensureSession();
		throw err;
	}
}

export const markRead = (id: string, account_id: string, scope = getRepositoryScope()) =>
	postRead("notifications/read", { id, account_id }, scope);

export const markReadAll = (account_id: string, scope = getRepositoryScope()) =>
	postRead("notifications/read-all", { account_id }, scope);
