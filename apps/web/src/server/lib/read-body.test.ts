import { describe, expect, it } from "bun:test";
import { ApiError } from "./errors";
import { readJson } from "./read-body";

describe("readJson", () => {
	it("accepts absent and zero-byte optional bodies but validates every nonempty body", async () => {
		for (const body of [undefined, ""]) {
			const request = new Request("http://x", {
				method: "DELETE",
				...(body === undefined ? {} : { body }),
			});
			expect(await readJson(request, 100, true)).toBeUndefined();
		}
		for (const body of [" ", "{"])
			await expect(
				readJson(
					new Request("http://x", {
						method: "PUT",
						headers: { "content-type": "application/json" },
						body,
					}),
					100,
					true,
				),
			).rejects.toBeInstanceOf(ApiError);
		await expect(
			readJson(new Request("http://x", { method: "PUT", body: "{}" }), 100, true),
		).rejects.toBeInstanceOf(ApiError);
		expect(
			await readJson(
				new Request("http://x", {
					method: "PUT",
					headers: { "content-type": "application/json" },
					body: "null",
				}),
				100,
				true,
			),
		).toBeNull();
	});
	it("parses json and rejects oversized bodies", async () => {
		const ok = new Request("http://x", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ a: 1 }),
		});
		expect(await readJson(ok, 1000)).toEqual({ a: 1 });
		const big = new Request("http://x", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "x".repeat(50),
		});
		await expect(readJson(big, 10)).rejects.toBeInstanceOf(ApiError);
		await expect(
			readJson(new Request("http://x", { method: "POST", body: "{}" }), 100),
		).rejects.toBeInstanceOf(ApiError);
		const empty = new Request("http://x", {
			method: "POST",
			headers: { "content-type": "application/json" },
		});
		await expect(readJson(empty, 100)).rejects.toBeInstanceOf(ApiError);
		const bad = new Request("http://x", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{",
		});
		await expect(readJson(bad, 100)).rejects.toBeInstanceOf(ApiError);
		await expect(
			readJson(
				new Request("http://x", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: new Uint8Array([0xff, 0xfe, 0x22, 0x61, 0x22]),
				}),
				100,
			),
		).rejects.toBeInstanceOf(ApiError);
		await expect(
			readJson(
				new Request("http://x", {
					method: "POST",
					headers: { "content-type": "application/json; charset=iso-8859-1" },
					body: "{}",
				}),
				100,
			),
		).rejects.toBeInstanceOf(ApiError);
	});
});
