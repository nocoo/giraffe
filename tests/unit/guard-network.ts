import { vi } from "bun:test";

function denyNetwork(): Promise<Response> {
	throw new Error("network denied in L1");
}

vi.stubGlobal("fetch", denyNetwork);
