import { describe, expect, it, vi } from "bun:test";
import { sqliteFixture } from "../../../../../../tests/fixtures/sqlite";
import { ApiError } from "../errors";
import { createDb } from "./d1";

describe("createDb", () => {
	it("counts concurrent statements while a batch is pending", async () => {
		const raw = sqliteFixture();
		const batch = raw.batch.bind(raw);
		let release = () => {};
		const barrier = new Promise<void>((resolve) => {
			release = resolve;
		});
		vi.spyOn(raw, "batch").mockImplementation(async (statements) => {
			await barrier;
			return batch(statements);
		});
		const db = createDb(raw, undefined, 2);
		const pending = db.batch([db.prepare("SELECT 1 AS n")]);
		await db.prepare("SELECT 1 AS n").first();
		expect(db.statements).toBe(2);
		await expect(db.prepare("SELECT 1 AS n").first()).rejects.toMatchObject({ code: "db_error" });
		release();
		await pending;
	});
	it("counts statements and rejects the 81st before execute", async () => {
		const db = createDb(sqliteFixture());
		for (let i = 0; i < 80; i += 1) {
			await db.prepare("SELECT 1 AS n").first();
		}
		expect(db.statements).toBe(80);
		await expect(db.prepare("SELECT 1 AS n").first()).rejects.toBeInstanceOf(ApiError);
		const other = createDb(sqliteFixture());
		expect(other.statements).toBe(0);
		await other.prepare("SELECT 1 AS n").bind().first();
		expect(other.statements).toBe(1);
		expect(await other.prepare("SELECT 1 AS n").first("n")).toBe(1);
		expect(
			await other.prepare("SELECT * FROM accounts WHERE id = ?").bind("missing").first("id"),
		).toBeNull();
		await expect(other.prepare("NOPE").first()).rejects.toMatchObject({ code: "db_error" });
		await expect(other.prepare("NOPE").all()).rejects.toMatchObject({ code: "db_error" });
		await expect(other.prepare("NOPE").run()).rejects.toMatchObject({ code: "db_error" });
	});
	it("returns SELECT results from the local D1 batch fixture in statement order", async () => {
		const raw = sqliteFixture();
		const rows = await raw.batch<{ value: number }>([
			raw.prepare("SELECT ? AS value").bind(1),
			raw.prepare("WITH number AS (SELECT ? AS value) SELECT value FROM number").bind(2),
		]);
		expect(rows.map((row) => row.results)).toEqual([[{ value: 1 }], [{ value: 2 }]]);
	});
});
