import { readFile } from "node:fs/promises";
import { Glob } from "bun";
import cloudflareConfig from "../apps/web/cloudflare.config";

const ALLOWED_FETCH = new Set([
	"apps/web/src/client/lib/api.ts",
	"apps/web/src/server/lib/github-client.ts",
	"apps/web/src/server/middleware/access.ts",
	"apps/web/src/server/lib/author-profile.ts",
	"apps/web/src/server/lib/project-identity.ts",
]);

let failed = false;
const fail = (message: string) => {
	console.error(message);
	failed = true;
};

for (const mode of ["production", "default"] as const) {
	const resolved =
		typeof cloudflareConfig === "function"
			? await cloudflareConfig({ mode, isPreview: false })
			: cloudflareConfig;
	const env = (resolved.worker?.env ?? {}) as Record<string, { type?: string; value?: unknown }>;
	for (const forbiddenKey of ["GITHUB_API_BASE", "HEXLY_API_BASE", "ACCESS_JWKS_URL"] as const) {
		if (forbiddenKey in env) {
			fail(`apps/web/cloudflare.config.ts (${mode}) must not define ${forbiddenKey}`);
		}
	}
	const environmentVar = env.ENVIRONMENT?.value;
	if (environmentVar === "development" || environmentVar === "test") {
		fail(`apps/web/cloudflare.config.ts (${mode}) must not set ENVIRONMENT=${environmentVar}`);
	}
}

const apiClient = await readFile("apps/web/src/client/lib/api.ts", "utf8");
for (const match of apiClient.matchAll(/\bfetch\s*\(\s*([^,)]+)/g)) {
	if (!/^["'`]\/api\//.test(match[1]?.trim() ?? "")) {
		fail(`apps/web/src/client/lib/api.ts: client fetch URL must start with /api/`);
	}
}

for await (const file of new Glob("apps/web/src/**/*.{ts,tsx}").scan(".")) {
	if (file.includes(".test.") || file.includes("/__tests__/") || ALLOWED_FETCH.has(file)) continue;
	const text = await readFile(file, "utf8");
	if (/\b(?:globalThis|window|self|global)\s*(?:\.\s*fetch|\[\s*["']fetch["']\s*\])/.test(text)) {
		fail(`${file}: forbidden global fetch access`);
	}
}

if (failed) process.exit(1);
console.log("gate:invariants passed");
