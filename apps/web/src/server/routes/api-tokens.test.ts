import { expect, it } from "bun:test";
import { createServerFixture, TEST_ORIGIN } from "../../../../../tests/fixtures/server-app";

const id = "a".repeat(21);
it("keeps browser token CRUD behind Access and Origin", async () => {
	const s = await createServerFixture({ accountId: id, login: "nocoo", isActive: false, at: "t" });
	const call = (path: string, method = "GET", body?: unknown, origin = TEST_ORIGIN) =>
		s.call(path, { method, body, headers: { origin } });
	expect((await call("tokens")).status).toBe(400);
	expect((await call(`tokens?account_id=${"b".repeat(21)}`)).status).toBe(404);
	expect((await call("tokens/missing", "PATCH", { account_id: id, label: "missing" })).status).toBe(
		404,
	);
	const created = await call("tokens", "POST", {
		account_id: id,
		label: "External bot",
		scopes: ["agent:read", "agent:write"],
		expires_in_days: 1,
	});
	expect(created.status).toBe(201);
	const token = (await created.json()) as { id: string; token: string };
	expect(token.token).toMatch(/^giraffe_/);
	const listed = (await (await call(`tokens?account_id=${id}`)).json()) as {
		items: Record<string, unknown>[];
	};
	expect(listed.items).toHaveLength(1);
	expect(listed.items[0]).not.toHaveProperty("token");
	expect(listed.items[0]).not.toHaveProperty("token_hash");
	expect(
		(
			await call(`tokens/${token.id}`, "PATCH", {
				account_id: id,
				label: "renamed",
				scopes: ["agent:read"],
			})
		).status,
	).toBe(200);
	expect(
		(await call(`tokens/${token.id}`, "PATCH", { account_id: id, scopes: ["app:write"] })).status,
	).toBe(403);
	expect(
		(
			await call(
				`tokens/${token.id}`,
				"PATCH",
				{ account_id: id, label: "no" },
				"https://evil.test",
			)
		).status,
	).toBe(403);
	expect((await call("tokens", "POST", [])).status).toBe(400);
	expect((await call("tokens", "POST", { account_id: id })).status).toBe(400);
	expect((await call(`tokens/${token.id}`, "DELETE", { account_id: id, extra: 1 })).status).toBe(
		400,
	);
	expect((await call(`tokens/${token.id}`, "DELETE", { account_id: id })).status).toBe(204);
	expect((await call(`v1/me`, "GET", undefined)).status).toBe(401);
});
