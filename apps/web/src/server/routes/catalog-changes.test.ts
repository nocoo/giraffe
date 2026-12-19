import { expect, it } from "bun:test";
import { createServerFixture } from "../../../../../tests/fixtures/server-app";

async function fixture(scopes: ("observations:read" | "app:read")[] = ["observations:read"]) {
	const s = await createServerFixture({
		login: "nocoo",
		at: "2026-10-21T00:00:00.000Z",
		repos: [],
	});
	const token = await s.mint(scopes);
	const request = (
		query = "since=2026-10-21T00%3A00%3A00.000Z",
		options: { account?: string; token?: string; method?: string; tag?: string } = {},
	) =>
		s.call(`/api/v1/accounts/${options.account ?? "a"}/catalog/changes?${query}`, {
			method: options.method ?? "GET",
			bearer: options.token ?? token.token,
			headers: options.tag ? { "If-None-Match": options.tag } : {},
		});
	return { raw: s.raw, request };
}

it("R7 catalog changes is explicitly uninitialized instead of fabricating an empty complete history", async () => {
	const context = await fixture();
	const before = await context.raw.prepare("SELECT * FROM refresh_snapshots ORDER BY kind").all();
	const tokensBefore = await context.raw.prepare("SELECT * FROM api_tokens ORDER BY id").all();
	const response = await context.request();
	expect(response.status).toBe(409);
	expect(await response.json()).toMatchObject({ error: { code: "catalog_unpublished" } });
	expect(response.headers.get("cache-control")).toBe("private, no-store");
	expect(await context.raw.prepare("SELECT * FROM refresh_snapshots ORDER BY kind").all()).toEqual(
		before,
	);
	expect(await context.raw.prepare("SELECT * FROM api_tokens ORDER BY id").all()).toEqual(
		tokensBefore,
	);
});

it.each([
	"",
	"since=",
	"since=yesterday",
	"since=2026-10-21",
	"since=2026-10-21T00%3A00%3A00",
	"since=2026-02-30T00%3A00%3A00Z",
	"since=2026-10-21T00%3A00%3A00Z&since=2026-10-21T00%3A00%3A00Z",
	"since=2026-10-21T00%3A00%3A00Z&scope=all",
	"since=2026-10-21T00%3A00%3A00Z&include=removed",
])(
	"R7 catalog changes rejects malformed, missing, duplicate or unknown filters: %s",
	async (query) => {
		const context = await fixture();
		const response = await context.request(query);
		expect(response.status).toBe(400);
		expect(await response.json()).toMatchObject({ error: { code: "validation_failed" } });
	},
);

it("R7 catalog changes enforces account-bound observation credentials and observation-only methods", async () => {
	const context = await fixture();
	expect((await context.request(undefined, { token: "invalid-fixture-token" })).status).toBe(401);
	expect((await context.request(undefined, { account: "other" })).status).toBe(403);
	expect((await context.request(undefined, { method: "POST" })).status).toBe(405);
	const managementOnly = await fixture(["app:read"]);
	expect((await managementOnly.request()).status).toBe(403);
});

it("R7 catalog changes returns catalog_unpublished even with a current refresh catalog and conditional headers", async () => {
	const context = await fixture();
	const at = "2026-10-22T00:00:00.000Z";
	await context.raw
		.prepare(
			"INSERT INTO refresh_catalog(account_id,repo_id,repo,discovered_day,timezone,payload,fetched_at) VALUES('a','R_CURRENT','nocoo/current','2026-10-22','Asia/Shanghai','{}',?)",
		)
		.bind(at)
		.run();
	const before = await context.raw.prepare("SELECT * FROM api_tokens").all();
	const response = await context.request(
		`since=${encodeURIComponent("2026-10-22T08:00:00+08:00")}`,
	);
	expect(response.status).toBe(409);
	expect(await response.json()).toMatchObject({
		error: { code: "catalog_unpublished" },
	});
	expect(response.headers.get("etag")).toBeNull();
	const conditional = await context.request(`since=${at}`, { tag: 'W/"retired"' });
	expect(conditional.status).toBe(409);
	expect(await conditional.json()).toMatchObject({ error: { code: "catalog_unpublished" } });
	expect(conditional.headers.get("cache-control")).toBe("private, no-store");
	expect(conditional.headers.get("vary")).toBe("Authorization");
	expect(await context.raw.prepare("SELECT * FROM api_tokens").all()).toEqual(before);
	expect((await context.request("since=invalid", { tag: "*" })).status).toBe(400);
});
