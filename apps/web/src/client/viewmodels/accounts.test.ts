import { afterEach, describe, expect, it, vi } from "bun:test";
import { ApiError } from "../lib/error-ui";
import {
	accountFieldError,
	activateAccount,
	createAccount,
	deleteAccount,
	displayName,
	loadAccounts,
	loadMe,
} from "./accounts";
import { getActiveAccountId, setActiveAccountId } from "./session";

const PAT = `ghp_${"A".repeat(36)}`;

describe("accounts and identity viewmodel", () => {
	afterEach(() => {
		setActiveAccountId(null);
		vi.stubGlobal("fetch", () => {
			throw new Error("network denied in L1");
		});
	});

	it("resolves display name and loads /api/me", async () => {
		expect(displayName({ email: "a@b.c", name: "Alice", avatar: null })).toBe("Alice");
		expect(displayName({ email: "a@b.c", name: "  ", avatar: null })).toBe("a@b.c");
		vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
			expect(String(input)).toBe("/api/me");
			return Response.json({ email: "a@b.c", name: "Alice", avatar: null });
		});
		expect(await loadMe()).toEqual({ email: "a@b.c", name: "Alice", avatar: null });
	});

	it("maps account field errors and creates active/inactive accounts", async () => {
		expect(
			accountFieldError(new ApiError(400, "scopes_missing", "缺少权限：read:org、notifications")),
		).toBe("缺少权限：read:org、notifications");
		expect(accountFieldError(new Error("x"))).toBeNull();
		expect(accountFieldError(new ApiError(400, "validation_failed", "bad"))).toBe("bad");
		expect(accountFieldError(new ApiError(401, "github_unauthorized", "no"))).toBe("令牌无效");
		expect(accountFieldError(new ApiError(500, "db_error", "d1 error"))).toBe("保存失败");
		expect(accountFieldError(new ApiError(500, "encryption_misconfigured", "missing"))).toBe(
			"加密未配置",
		);
		expect(accountFieldError(new ApiError(500, "internal_error", "boom"))).toBeNull();

		let active = true;
		const urls: string[] = [];
		vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			urls.push(`${init?.method ?? "GET"} ${url}`);
			if (url === "/api/accounts" && init?.method === "POST") {
				expect(String(init.body)).toContain(PAT);
				return Response.json(
					{
						id: active ? "acc1" : "acc2",
						login: "octocat",
						avatar_url: "",
						token_last4: "AAAA",
						scopes: "repo",
						capabilities: { repo: true },
						is_active: active,
					},
					{ status: 201 },
				);
			}
			throw new Error(url);
		});
		expect((await createAccount(PAT)).id).toBe("acc1");
		expect(getActiveAccountId()).toBe("acc1");
		setActiveAccountId(null);
		active = false;
		await createAccount(PAT);
		expect(getActiveAccountId()).toBeNull();
		expect(urls).toEqual(["POST /api/accounts", "POST /api/accounts"]);
	});

	it("loads, activates, and deletes accounts", async () => {
		const urls: string[] = [];
		vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			urls.push(`${init?.method ?? "GET"} ${url}`);
			if (url === "/api/accounts" && !init?.method) {
				return Response.json({
					accounts: [
						{
							id: "acc2",
							login: "octocat",
							avatar_url: "",
							token_last4: "AAAA",
							scopes: "repo",
							capabilities: { repo: true },
							is_active: true,
						},
					],
				});
			}
			if (url === "/api/accounts/acc2/activate") {
				return Response.json({ id: "acc2", is_active: true });
			}
			if (url === "/api/accounts/acc2" && init?.method === "DELETE") {
				return new Response(null, { status: 204 });
			}
			throw new Error(`${init?.method} ${url}`);
		});
		expect(await loadAccounts()).toHaveLength(1);
		await activateAccount("acc2");
		expect(getActiveAccountId()).toBe("acc2");
		await deleteAccount("acc2");
		expect(getActiveAccountId()).toBeNull();
		expect(urls).toEqual([
			"GET /api/accounts",
			"POST /api/accounts/acc2/activate",
			"DELETE /api/accounts/acc2",
		]);
	});
});
