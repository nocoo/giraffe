import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { CF_BIN, createRunner, ROOT, readBody, sendJson, WEB_DIR } from "./e2e-harness";
import { refreshGraphqlStub } from "./refresh-stub";

const persist = join(ROOT, ".cloudflare/e2e-pw");
const tmp = join(ROOT, ".cloudflare/e2e-pw-run");
const workerPort = 27045;
const githubPort = 27046;
const runner = createRunner();
runner.registerSignals();

await runner.listenTracked(githubPort, (req, res) => {
	const url = new URL(req.url ?? "/", `http://127.0.0.1:${githubPort}`);
	if (url.pathname.startsWith("/hexly/")) return sendJson(res, 404, {});
	void (async () => {
		const auth = req.headers.authorization ?? "";
		if (url.pathname === "/user") {
			if (auth.includes("B".repeat(8))) return sendJson(res, 401, {});
			return sendJson(
				res,
				200,
				{ login: "octocat", avatar_url: "" },
				{ "X-OAuth-Scopes": "repo, read:org, read:user, notifications" },
			);
		}
		if (url.pathname === "/graphql") {
			const body = JSON.parse((await readBody(req)) || "{}") as {
				query?: string;
				variables?: Record<string, unknown>;
			};
			const refresh = refreshGraphqlStub(String(body.query ?? ""), body.variables ?? {});
			return sendJson(res, refresh ? 200 : 404, refresh ?? {});
		}
		if (url.pathname.startsWith("/repos/octocat/hello-world/")) {
			return sendJson(
				res,
				200,
				url.pathname.endsWith("actions/runs") ? { total_count: 0, workflow_runs: [] } : [],
			);
		}
		sendJson(res, 404, {});
	})().catch(() => {
		res.statusCode = 500;
		res.end("{}");
	});
});

try {
	await mkdir(tmp, { recursive: true });
	const builtIndex = join(WEB_DIR, ".cloudflare/output/v1/workers/default/assets/index.html");
	if (process.env.GIRAFFE_SKIP_BUILD !== "1" || !existsSync(builtIndex)) {
		await runner.run(CF_BIN, ["build"], {}, WEB_DIR);
	}
	await runner.withWorker(
		{ port: workerPort, persist, mode: "bdd", logPath: join(tmp, "cf-A.log") },
		async () => {
			await runner.run(
				join(ROOT, "node_modules/.bin/playwright"),
				["test", "--config", "playwright.config.ts", ...process.argv.slice(2)],
				{ GIRAFFE_E2E: `http://127.0.0.1:${workerPort}` },
			);
		},
	);
} finally {
	await runner.shutdown();
}
