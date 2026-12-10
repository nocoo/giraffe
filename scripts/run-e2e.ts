import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { hexlyProjectFixture } from "../tests/fixtures/project-identity";
import { createRunner, ROOT, readBody, sendJson, ZERO_KEY } from "./e2e-harness";
import { refreshGraphqlStub, refreshRestStub } from "./refresh-stub";

const persist = join(ROOT, ".wrangler/e2e");
const tmp = join(ROOT, ".wrangler/e2e-run");
const runner = createRunner();
runner.registerSignals();

let githubHits = 0;
await runner.listenTracked(17046, (req, res) => {
	const url = new URL(req.url ?? "/", "http://127.0.0.1:17046");
	if (url.pathname.startsWith("/hexly/")) {
		if (req.headers.authorization) return sendJson(res, 403, {});
		if (url.pathname === "/hexly/team/app.web-kit") return sendJson(res, 200, hexlyProjectFixture);
		if (url.pathname === "/hexly/team/unavailable")
			return sendJson(res, 503, { message: "upstream diagnostics" });
		return sendJson(res, 404, {});
	}
	if (url.pathname === "/_count") return void res.end(String(githubHits));
	if (url.pathname === "/_reset") {
		githubHits = 0;
		return void res.end("0");
	}
	githubHits += 1;
	void (async () => {
		const auth = req.headers.authorization ?? "";
		const owner = auth.includes("U".repeat(8)) ? "phase2" : "octocat";
		const refreshRest = refreshRestStub(url);
		if (refreshRest !== null) {
			if (url.pathname.endsWith("/code-scanning/alerts"))
				return sendJson(res, 404, { message: "Not Found" });
			if (url.pathname.endsWith("/dependabot/alerts")) {
				return sendJson(res, 200, [
					{
						number: 7,
						state: "open",
						created_at: "2026-01-05T03:00:00Z",
						html_url: "https://github.com/phase2/demo/security/7",
						security_advisory: { summary: "Observed vulnerability", severity: "high" },
					},
				]);
			}
			return sendJson(res, 200, refreshRest);
		}
		if (url.pathname === "/user") {
			if (auth.includes("B".repeat(8))) return sendJson(res, 401, {});
			if (auth.includes("D".repeat(8))) {
				return sendJson(
					res,
					200,
					{ login: "hubot", avatar_url: "" },
					{ "X-OAuth-Scopes": "repo, read:org, read:user, notifications" },
				);
			}
			const scopes = auth.includes("C".repeat(8))
				? "repo"
				: "repo, read:org, read:user, notifications";
			return sendJson(res, 200, { login: owner, avatar_url: "" }, { "X-OAuth-Scopes": scopes });
		}
		if (url.pathname === "/graphql") {
			const body = JSON.parse((await readBody(req)) || "{}") as {
				query?: string;
				variables?: Record<string, unknown>;
			};
			const refresh = refreshGraphqlStub(String(body.query ?? ""), body.variables ?? {}, owner);
			return sendJson(res, refresh ? 200 : 404, refresh ?? {});
		}
		if (
			(req.method === "PATCH" && url.pathname.startsWith("/notifications/threads/")) ||
			(req.method === "PUT" && url.pathname === "/notifications")
		) {
			res.statusCode = 205;
			return void res.end();
		}
		if (url.pathname.startsWith("/repos/octocat/hello-world/")) {
			return sendJson(
				res,
				200,
				url.pathname.endsWith("/actions/runs") ? { total_count: 0, workflow_runs: [] } : [],
			);
		}
		sendJson(res, 404, {});
	})().catch(() => {
		res.statusCode = 500;
		res.end("{}");
	});
});

const b64url = (bytes: Uint8Array) =>
	btoa(String.fromCharCode(...bytes))
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/, "");
const pair = (await crypto.subtle.generateKey(
	{
		name: "RSASSA-PKCS1-v1_5",
		modulusLength: 2048,
		publicExponent: new Uint8Array([1, 0, 1]),
		hash: "SHA-256",
	},
	true,
	["sign", "verify"],
)) as CryptoKeyPair;
const jwk = Object.assign(
	(await crypto.subtle.exportKey("jwk", pair.publicKey)) as Record<string, unknown>,
	{ kid: "e2e", alg: "RS256", use: "sig" },
);
async function signJwt(payload: Record<string, unknown>): Promise<string> {
	const enc = (v: unknown) => b64url(new TextEncoder().encode(JSON.stringify(v)));
	const head = `${enc({ alg: "RS256", kid: "e2e" })}.${enc(payload)}`;
	const sig = new Uint8Array(
		await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(head)),
	);
	return `${head}.${b64url(sig)}`;
}
const now = Math.floor(Date.now() / 1000);
const jwt = await signJwt({
	iss: "http://127.0.0.1:17047",
	aud: "giraffe-e2e",
	exp: now + 3600,
	email: "e2e@local",
	name: "e2e",
});
const tokens = {
	jwt,
	jwtBadAud: await signJwt({
		iss: "http://127.0.0.1:17047",
		aud: "wrong",
		exp: now + 3600,
		email: "e2e@local",
	}),
	jwtBadSig: `${jwt.slice(0, Math.max(0, jwt.length - 4))}aaaa`,
};

await runner.listenTracked(17047, (req, res) => {
	if (req.url?.includes("/cdn-cgi/access/certs")) return sendJson(res, 200, { keys: [jwk] });
	res.statusCode = 404;
	res.end();
});

async function suite(name: "A" | "B"): Promise<void> {
	const assets = join(tmp, "dist/client");
	await mkdir(assets, { recursive: true });
	await writeFile(join(assets, "index.html"), "<!doctype html><title>giraffe</title>\n");
	const config = await runner.writeWranglerConfig(tmp, 17045, assets);
	const envFile = join(tmp, `.env.${name}`);
	const envLines = [
		name === "A" ? "ENVIRONMENT=development" : "ENVIRONMENT=test",
		"TOKEN_ENCRYPTION_KEY_CURRENT=1",
		`TOKEN_ENCRYPTION_KEY_V1=${ZERO_KEY}`,
		"GITHUB_API_BASE=http://127.0.0.1:17046",
		"HEXLY_API_BASE=http://127.0.0.1:17046/hexly",
		...(name === "B"
			? [
					"CF_ACCESS_TEAM_DOMAIN=http://127.0.0.1:17047",
					"CF_ACCESS_AUD=giraffe-e2e",
					"ACCESS_JWKS_URL=http://127.0.0.1:17047/cdn-cgi/access/certs",
				]
			: []),
	];
	await writeFile(envFile, `${envLines.join("\n")}\n`);
	const logPath = join(tmp, `wrangler-${name}.log`);
	await runner.withWorker({ port: 17045, persist, tmp, config, envFile, logPath }, async () => {
		const suiteB = [
			"tests/api/project-identity.test.ts",
			"tests/api/collection-retirement.test.ts",
		];
		const targets =
			process.argv.length > 2 ? process.argv.slice(2) : name === "B" ? suiteB : ["tests/api"];
		await runner.run(
			join(ROOT, "node_modules/.bin/vitest"),
			["run", ...targets, "--config", "vitest.e2e.config.ts"],
			{
				GIRAFFE_SUITE: name,
				GIRAFFE_E2E: "http://127.0.0.1:17045",
				GIRAFFE_JWT: tokens.jwt,
				GIRAFFE_JWT_BAD_AUD: tokens.jwtBadAud,
				GIRAFFE_JWT_BAD_SIG: tokens.jwtBadSig,
				GIRAFFE_WRANGLER_LOG: logPath,
				GIRAFFE_PERSIST: persist,
				GIRAFFE_CONFIG: config,
			},
		);
	});
}

try {
	await mkdir(tmp, { recursive: true });
	await suite("A");
	await suite("B");
} finally {
	await runner.shutdown();
}
