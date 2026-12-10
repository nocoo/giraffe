import { readFile } from "node:fs/promises";
import { Glob } from "bun";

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

const wrangler = await readFile("wrangler.toml", "utf8");
for (const [pattern, label] of [
	[/\bGITHUB_API_BASE\b/, "GITHUB_API_BASE"],
	[/\bHEXLY_API_BASE\b/, "HEXLY_API_BASE"],
	[/\bACCESS_JWKS_URL\b/, "ACCESS_JWKS_URL"],
	[/\bENVIRONMENT\s*=\s*["']development["']/, 'ENVIRONMENT = "development"'],
	[/\bENVIRONMENT\s*=\s*["']test["']/, 'ENVIRONMENT = "test"'],
] as const) {
	if (pattern.test(wrangler)) fail(`wrangler.toml must not contain ${label}`);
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
