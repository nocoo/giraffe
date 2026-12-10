import { ApiError, asErrorCode } from "./error-ui";
import { getLocalEnvironment, isRemoteReadOnly } from "./local-environment";

async function request<T>(resource: string, method?: string, body?: unknown): Promise<T> {
	const environment = getLocalEnvironment();
	const selection = resource === "__local/environment";
	if (isRemoteReadOnly() && !selection && method && method !== "GET") {
		throw new ApiError(403, "local_read_only", "线上数据为只读，请切回 Local 后操作");
	}
	const headers = new Headers();
	if (body !== undefined) headers.set("content-type", "application/json");
	if (environment) {
		headers.set("x-giraffe-local-instance", environment.instanceId);
		if (selection) headers.set("x-giraffe-local-csrf", environment.csrfToken);
	}
	const init: RequestInit = { credentials: "same-origin", headers };
	if (method) init.method = method;
	if (body !== undefined) init.body = JSON.stringify(body);
	const res = await fetch(`/api/${resource}`, init);
	if (res.status === 204) return undefined as T;
	const parsed: unknown = await res.json();
	if (!res.ok) {
		const err =
			parsed && typeof parsed === "object" && "error" in parsed
				? (parsed as { error?: { code?: string; message?: string } }).error
				: undefined;
		throw new ApiError(
			res.status,
			asErrorCode(typeof err?.code === "string" ? err.code : "internal_error"),
			typeof err?.message === "string" ? err.message : "request failed",
		);
	}
	return parsed as T;
}

export const apiGet = <T>(resource: string): Promise<T> => request<T>(resource);
export const apiPost = <T>(resource: string, body?: unknown): Promise<T> =>
	request<T>(resource, "POST", body);
export const apiDelete = async (resource: string): Promise<void> => {
	await request(resource, "DELETE");
};
export const apiWrite = <T>(
	resource: string,
	method: "PATCH" | "DELETE",
	body: unknown,
): Promise<T> => request<T>(resource, method, body);
