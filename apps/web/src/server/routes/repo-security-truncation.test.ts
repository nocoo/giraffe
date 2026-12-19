import { expect, it } from "bun:test";
import { createServerFixture } from "../../../../../tests/fixtures/server-app";
import { savedContentMeta, storedContent } from "../lib/content-version";
import { readRepositorySnapshot } from "../lib/db/snapshots";

const at = "2026-10-21T00:00:00.000Z";
const kind = "repo:owner/app:security";
const available = { status: "available", reason_code: null, reason: null };
const partial = { ...available, status: "partial" };

async function setup() {
	const s = await createServerFixture({ at, repos: [{ name_with_owner: "owner/app" }] });
	const token = await s.mint(["observations:read"]);
	const request = async (lane: "browser" | "machine") => {
		const path =
			lane === "browser"
				? "/api/repos/owner/app/security"
				: "/api/v1/accounts/a/repos/owner/app/security";
		const response = await s.call(path, { bearer: lane === "machine" ? token.token : undefined });
		expect(response.status).toBe(200);
		const body = (await response.json()) as Record<string, unknown>;
		return { body, data: lane === "browser" ? body : (body.data as Record<string, unknown>) };
	};
	return { db: s.db, request };
}

it.each(["browser", "machine"] as const)(
	"corrects legacy truncated repository security presentation without rewriting evidence on %s reads",
	async (lane) => {
		const { db, request } = await setup();
		const unavailable = {
			status: "unavailable",
			reason_code: "not_found",
			reason: "Not found",
		};
		const legacy = {
			fetched_at: at,
			truncated: true,
			unavailable: false,
			items: [{ source: "code_scanning", number: 1 }],
			dependabot_open: null,
			code_scanning_open: 100,
			features: { dependabot: unavailable, code_scanning: available },
		};
		const metadata = await savedContentMeta(kind, legacy);
		await db
			.prepare(
				"INSERT INTO refresh_snapshots(account_id,kind,payload,fetched_at,content_meta) VALUES('a',?,?,?,?)",
			)
			.bind(kind, JSON.stringify(legacy), at, metadata)
			.run();
		const before = await db.prepare("SELECT * FROM refresh_snapshots ORDER BY kind").all();
		const { body, data } = await request(lane);
		expect(data).toMatchObject({
			truncated: true,
			code_scanning_open: 100,
			features: { dependabot: unavailable, code_scanning: partial },
		});
		const saved = (await readRepositorySnapshot(db, "a", kind))?.data;
		expect(storedContent(saved)).toEqual(JSON.parse(metadata));
		if (lane === "machine") {
			expect(body.sourceVersion).toBe(JSON.parse(metadata).fullVersion);
			expect(body.contentVersion).toBe(JSON.parse(metadata).hash);
		}
		expect(await db.prepare("SELECT * FROM refresh_snapshots ORDER BY kind").all()).toEqual(before);
	},
);
