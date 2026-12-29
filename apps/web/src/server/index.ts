import { type Context, Hono, type MiddlewareHandler } from "hono";
import { type AppVars, type Env, envMode } from "./env";
import { fetchAuthorProfile } from "./lib/author-profile";
import { createDb } from "./lib/db/d1";
import { jsonError, toErrorResponse } from "./lib/errors";
import { SourceTiming } from "./lib/source-timing";
import { accessBypass, resolveIdentity } from "./middleware/access";
import { assertOrigin } from "./middleware/origin";
import { scheduleRefresh } from "./refresh-runner";
import { activateAccount, getAccounts, postAccount, removeAccount } from "./routes/accounts";
import { activityHeaders, getActivity } from "./routes/activity";
import { browserTokens } from "./routes/api-tokens";
import { getFactoryStream } from "./routes/factory";
import { liveResponse } from "./routes/live";
import { machineApi, REPO_SNAPSHOT_TABS } from "./routes/machine";
import { postRead, postReadAll } from "./routes/notifications";
import { getProjectIdentity } from "./routes/project-identity";
import { browserRefresh } from "./routes/refresh";
import {
	browserRepoAgentState,
	browserRepoMeta,
	privateNoStoreHeaders,
	repoGet,
	setRepoStar,
	setRepoStatistics,
} from "./routes/repos";
import { snapshotGet } from "./routes/snapshots";

export { RefreshRunner } from "./refresh-runner";

type App = Hono<{ Bindings: Env; Variables: AppVars }>;
type Handler = (c: Context<{ Bindings: Env; Variables: AppVars }>) => Response | Promise<Response>;

function allow(app: App, path: string, methods: string[]): void {
	app.all(path, async (c, next) => {
		if (!methods.includes(c.req.raw.method)) {
			return jsonError(405, "method_not_allowed", "method not allowed");
		}
		await next();
	});
}

function getOnly(app: App, path: string, handler: Handler, middleware?: MiddlewareHandler): void {
	allow(app, path, ["GET"]);
	if (middleware) app.get(path, middleware, handler);
	else app.on("GET", path, handler);
}

function postOnly(app: App, path: string, handler: Handler): void {
	allow(app, path, ["POST"]);
	app.post(path, handler);
}

const SNAPSHOT_ROUTES = [
	"repos",
	"issues",
	"prs",
	"insights",
	"alerts",
	"notifications",
	"ci",
	"factory",
] as const;

export function createApp(): App {
	const app = new Hono<{ Bindings: Env; Variables: AppVars }>();
	app.onError((err) => toErrorResponse(err));
	app.notFound((c) => {
		if (c.req.path.startsWith("/api")) {
			return jsonError(404, "not_found", "not found");
		}
		return c.env.ASSETS.fetch(c.req.raw);
	});
	app.use("/api/*", async (c, next) => {
		if (c.req.path.startsWith("/api/v1/")) {
			await next();
			return;
		}
		if (c.req.path === "/api/live" && c.req.raw.method === "GET") {
			return liveResponse(c.env, c.env.DB ? createDb(c.env.DB) : undefined);
		}
		const timing =
			c.req.method === "GET" &&
			/^\/api\/(?:repos(?:\/|$)|issues$|prs$|ci$|factory(?:\/|$))/.test(c.req.path)
				? new SourceTiming()
				: undefined;
		c.set("sourceTiming", timing);
		c.set("db", createDb(c.env.DB, timing?.recordD1.bind(timing)));
		const authenticate = () => resolveIdentity(c.req.raw, c.env);
		c.set(
			"identity",
			timing ? await timing.measureAsync("auth", authenticate) : await authenticate(),
		);
		assertOrigin(c.req.raw, envMode(c.env.ENVIRONMENT), accessBypass(c.env));
		if (timing) await timing.measureAsync("build", next);
		else await next();
		if (timing && (c.res.status === 200 || c.res.status === 304))
			c.header("Server-Timing", timing.header());
	});
	app.route("/api/v1", machineApi());
	app.all("/api/refresh-runs", browserRefresh);
	app.all("/api/refresh-runs/:id", browserRefresh);
	app.all("/api/refresh-runs/:id/cancel", browserRefresh);
	getOnly(app, "/api/activity", getActivity, activityHeaders);
	allow(app, "/api/tokens", ["GET", "POST"]);
	app.on(["GET", "POST"], "/api/tokens", browserTokens);
	allow(app, "/api/tokens/:id", ["PATCH", "DELETE"]);
	app.on(["PATCH", "DELETE"], "/api/tokens/:id", browserTokens);
	allow(app, "/api/live", ["GET"]);
	getOnly(app, "/api/me", async (c) => {
		const identity = c.get("identity");
		const profile = await fetchAuthorProfile(identity.email);
		return c.json({
			email: identity.email,
			name: profile.name ?? identity.name,
			avatar: profile.avatar,
		});
	});
	getOnly(app, "/api/projects/:owner/:repo", getProjectIdentity);
	allow(app, "/api/accounts", ["GET", "POST"]);
	app.on("GET", "/api/accounts", getAccounts);
	app.post("/api/accounts", postAccount);
	postOnly(app, "/api/accounts/:id/activate", activateAccount);
	allow(app, "/api/accounts/:id", ["DELETE"]);
	app.delete("/api/accounts/:id", removeAccount);
	postOnly(app, "/api/repos/:owner/:name/star", setRepoStar);
	postOnly(app, "/api/repos/:owner/:name/statistics", setRepoStatistics);
	getOnly(app, "/api/factory/repos/:owner/:name/:stream", getFactoryStream);
	for (const kind of SNAPSHOT_ROUTES) getOnly(app, `/api/${kind}`, (c) => snapshotGet(c, kind));
	getOnly(app, "/api/repos/:owner/:name/agent-state", browserRepoAgentState, privateNoStoreHeaders);
	getOnly(app, "/api/repos/:owner/:name/meta", browserRepoMeta, privateNoStoreHeaders);
	getOnly(app, "/api/repos/:owner/:name", (c) => repoGet(c, "details"));
	for (const tab of REPO_SNAPSHOT_TABS)
		if (tab !== "details") getOnly(app, `/api/repos/:owner/:name/${tab}`, (c) => repoGet(c, tab));
	postOnly(app, "/api/notifications/read", postRead);
	postOnly(app, "/api/notifications/read-all", postReadAll);
	return app;
}

const app = createApp();

export default {
	scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): void {
		ctx.waitUntil(scheduleRefresh(env, event.scheduledTime));
	},
	fetch(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response> {
		const path = new URL(request.url).pathname;
		if (path === "/api" || path.startsWith("/api/")) {
			return app.fetch(request, env, ctx);
		}
		return env.ASSETS.fetch(request);
	},
} satisfies ExportedHandler<Env>;
