import { afterAll, beforeAll, expect, it } from "bun:test";
import type { CiReport, CiRun } from "../../apps/web/src/lib/ci-health";
import type { FactoryWindow } from "../../apps/web/src/lib/factory-types";
import type { SnapshotFreshness } from "../../apps/web/src/lib/snapshot-freshness";
import { savedContentMeta } from "../../apps/web/src/server/lib/content-version";
import { factoryFixture } from "../fixtures/factory-snapshot";
import {
	browserApi,
	githubHitCount,
	insertAccountSql,
	machineApi,
	quote,
	localD1Rows as rows,
	savedSnapshotSql,
} from "./harness";

const account = "batch1aaaaaaaaaaaaaaa";
const baseline = "2026-10-18T12:50:00.000Z";
const latest = "2026-10-20T12:02:00.000Z";
const catalogAt = "2026-10-19T00:00:00.000Z";
const removed = "nocoo/rsshub";
const names = ["nocoo/recovered", "nocoo/baseline", "nocoo/missing", "nocoo/broken"];
let bearer = "";
let originalActive: string | null = null;
let seeded = false;

type SavedObservation = {
	contentVersion: string | null;
	sourceVersion: string;
	source: { resource: string };
	data: unknown;
};

async function snapshot(
	kind: string,
	data: Record<string, unknown>,
	at = latest,
	window?: FactoryWindow,
) {
	const payload = { fetched_at: at, truncated: false, ...data };
	return savedSnapshotSql(
		account,
		kind,
		payload,
		at,
		await savedContentMeta(kind, payload, window),
	);
}

async function machine(path: string, status = 200) {
	const response = await machineApi(`v1/accounts/${account}/${path}`, bearer);
	expect(response.status).toBe(status);
	return response;
}

const snapshotRows = () =>
	rows(
		`SELECT kind,payload FROM refresh_snapshots WHERE account_id=${quote(account)} ORDER BY kind`,
	);

function runs(workflow: string, conclusions: string[], branch = "trunk", day = 20): CiRun[] {
	return conclusions.map((conclusion, index) => ({
		id: day * 100 + index,
		name: workflow,
		html_url: "https://github.com/nocoo/recovered/actions/runs/1",
		status: "completed",
		conclusion,
		event: "push",
		head_branch: branch,
		created_at: `2026-10-${String(day - index).padStart(2, "0")}T00:00:00.000Z`,
		updated_at: `2026-10-${String(day - index).padStart(2, "0")}T00:00:00.000Z`,
	}));
}

beforeAll(async () => {
	originalActive = (rows("SELECT id FROM accounts WHERE is_active=1")[0]?.id as string) ?? null;
	const repos = names.map((name) => ({
		name_with_owner: name,
		owner_login: "nocoo",
		is_archived: false,
		is_fork: false,
		pushed_at: baseline,
		open_issue_count: 90,
	}));
	const publication = factoryFixture();
	const repo = publication.repos[0];
	if (!repo) throw new Error("factory fixture missing");
	publication.account_id = account;
	publication.repos = [names[0] as string, removed].map((name) => ({
		...repo,
		id: name === names[0] ? repo.id : `R_${name}`,
		name,
		observation: {
			version: publication.runId,
			window: publication.window,
			refreshedAt: baseline,
			source: "legacy" as const,
		},
	}));
	publication.inventory.excluded = [{ name: removed, reason: "archived" }];
	const statements = [
		"UPDATE accounts SET is_active=0 WHERE is_active=1;",
		insertAccountSql(account, "nocoo", latest, true),
		snapshot("repos", { repos, repository_fetched_at: { "NOCOO/RECOVERED": latest } }, catalogAt),
		snapshot("factory", { ...publication }),
	];
	for (const name of [names[0] as string, removed]) {
		statements.push(
			snapshot(
				`factory:${name}:commits`,
				{
					runId: publication.runId,
					items: [],
					next: null,
					ranges: [],
					coverage: { ...repo.coverage.commits, status: "complete", fetchedAt: baseline },
				},
				latest,
				publication.window,
			),
		);
	}
	for (const [kind, key] of [
		["issues", "issues"],
		["prs", "pull_requests"],
		["alerts", "items"],
		["notifications", "notifications"],
		["insights", "insights"],
	] as const) {
		statements.push(
			snapshot(
				kind,
				{
					truncated: kind === "alerts" || kind === "issues",
					[key]: [names[0], names[1], removed].map((name_with_owner, number) => ({
						name_with_owner,
						number,
						title: "retained baseline",
						source: "dependabot",
					})),
					repository_fetched_at: {
						"NOCOO/RECOVERED": kind === "prs" ? baseline : latest,
						[removed]: latest,
					},
				},
				baseline,
			),
		);
	}
	for (const name of [...names, removed]) {
		statements.push(
			snapshot(`repo:${name}:details`, { default_branch: "trunk" }),
			snapshot(`repo:${name}:releases`, { releases: [] }),
		);
	}
	statements.push(
		snapshot("repo:NOCOO/RECOVERED:prs", {
			pull_requests: [{ number: 40, title: "new per-repository data" }],
		}),
		snapshot(`repo:${removed}:prs`, { pull_requests: [{ number: 69 }] }),
		snapshot("repo:nocoo/recovered:actions", {
			runs: [
				...runs("Performance lab", ["success", ...Array<string>(6).fill("failure")]),
				...runs("CI", ["success", "failure", "failure"]),
				...runs("CI", ["failure", "failure"]).map((run, index) => ({
					...run,
					event: "pull_request",
					created_at: `2026-10-20T${index === 0 ? "09" : "08"}:00:00.000Z`,
				})),
			],
		}),
		snapshot("repo:nocoo/baseline:actions", {
			runs: [
				...runs("L3 Stress Reproduction", ["failure", "failure"], "trunk", 5),
				...runs("CI", ["failure", "failure"], "cursor/deleted"),
			],
		}),
		snapshot("repo:nocoo/broken:actions", { runs: runs("CI", ["failure", "failure"]) }),
		snapshot("repo:nocoo/missing:actions", { runs: runs("CI", ["success"], "feature/only") }),
		snapshot(`repo:${removed}:actions`, { runs: runs("CI", ["failure", "failure"]) }),
		`INSERT INTO repo_stars(account_id,repo) VALUES(${quote(account)},'NOCOO/RECOVERED'),(${quote(account)},'nocoo/baseline'),(${quote(account)},${quote(removed)});`,
	);
	rows((await Promise.all(statements)).join("\n"));
	seeded = true;
	const response = await browserApi("tokens", "POST", {
		account_id: account,
		label: "batch1 local regression",
		scopes: ["observations:read"],
		expires_in_days: 1,
	});
	expect(response.status).toBe(201);
	bearer = ((await response.json()) as { token: string }).token;
});

afterAll(() => {
	if (!seeded) return;
	rows(
		`DELETE FROM accounts WHERE id=${quote(account)};${originalActive ? `UPDATE accounts SET is_active=1 WHERE id=${quote(originalActive)};` : ""}`,
	);
});

it("exposes matching content versions on saved account and repository observations", async () => {
	const index = (await (await machine("sources")).json()) as {
		sources: { resource: string; contentVersion: string | null }[];
	};
	for (const resource of ["issues", "prs", "ci", "repos", "factory"]) {
		const obs = (await (await machine(resource)).json()) as SavedObservation;
		expect(obs.contentVersion).toMatch(/^sha256:[0-9a-f]{64}$/);
		expect(index.sources.find((s) => s.resource === `account:${resource}`)?.contentVersion).toBe(
			obs.contentVersion,
		);
	}
	for (const path of ["repos/nocoo/recovered/prs", "factory/repos/nocoo/recovered/commits"]) {
		const obs = (await (await machine(path)).json()) as SavedObservation;
		expect(obs.contentVersion).toMatch(/^sha256:[0-9a-f]{64}$/);
		expect(index.sources.find((s) => s.resource === obs.source.resource)?.contentVersion).toBe(
			obs.contentVersion,
		);
	}
});

it("applies last-write-wins to browser and machine stars over local HTTP", async () => {
	const created = await browserApi("tokens", "POST", {
		account_id: account,
		label: "star provenance acceptance",
		scopes: ["app:read", "app:write", "observations:read"],
		expires_in_days: 1,
	});
	expect(created.status).toBe(201);
	const token = (await created.json()) as { id: string; token: string };
	const req = (resource: string, method = "GET", body?: unknown) =>
		machineApi(`v1/accounts/${account}/${resource}`, token.token, method, body);
	const starRow = () =>
		rows(
			`SELECT * FROM repo_stars WHERE account_id=${quote(account)} AND lower(repo)='nocoo/missing'`,
		);
	try {
		expect((await req("stars/nocoo/missing", "PUT", { reason: "daily policy" })).status).toBe(200);
		expect(await (await req("stars")).json()).toMatchObject({
			items: expect.arrayContaining([
				{
					repo: "nocoo/missing",
					starred: true,
					source: "agent",
					updated_at: expect.any(String),
					reason: "daily policy",
				},
			]),
		});
		expect(
			(
				await browserApi("repos/nocoo/missing/star", "POST", {
					account_id: account,
					enabled: false,
				})
			).status,
		).toBe(200);
		expect(((await (await req("settings")).json()) as { stars: string[] }).stars).not.toContain(
			"nocoo/missing",
		);
		expect((await req("stars/nocoo/missing", "PUT", { reason: "latest decision" })).status).toBe(
			200,
		);
		expect(starRow()).toEqual([
			expect.objectContaining({ starred: 1, source: "agent", reason: "latest decision" }),
		]);
		expect((await req("stars/nocoo/missing", "DELETE", { reason: "latest removal" })).status).toBe(
			200,
		);
		expect(starRow()).toEqual([
			expect.objectContaining({ starred: 0, source: "agent", reason: "latest removal" }),
		]);
		expect((await req("stars/nocoo/missing", "PUT", { source: "owner" })).status).toBe(400);
		expect((await req("stars/outside/catalog", "PUT")).status).toBe(404);
	} finally {
		rows(
			`DELETE FROM repo_stars WHERE account_id=${quote(account)} AND lower(repo)='nocoo/missing';`,
		);
		expect((await browserApi(`tokens/${token.id}`, "DELETE", { account_id: account })).status).toBe(
			204,
		);
	}
});

it("excludes removed repositories from saved observations without writes or upstream traffic", async () => {
	const countBefore = await githubHitCount();
	const before = snapshotRows();
	for (const path of ["repos", "issues", "prs", "ci", "factory", "sources"]) {
		expect(JSON.stringify(await (await machine(path)).json()).toLowerCase()).not.toContain(removed);
	}
	for (const path of [
		"repos",
		"issues",
		"prs",
		"ci",
		"factory",
		"notifications",
		"alerts",
		"insights",
	]) {
		const res = await browserApi(path);
		expect(res.status).toBe(200);
		expect((await res.text()).toLowerCase()).not.toContain(removed);
	}
	expect(
		(await machineApi(`v1/accounts/${account}/repos/nocoo/rsshub/details`, bearer)).status,
	).toBe(404);
	expect(await (await browserApi("alerts?scope=starred")).json()).toMatchObject({
		truncated: true,
		freshness: { missing: 0 },
	});
	expect(await (await browserApi("insights?scope=starred")).json()).toMatchObject({
		truncated: true,
		freshness: { missing: 0 },
		insights: [
			{ name_with_owner: "nocoo/recovered", open_issue_count: 90, health: "watch" },
			{ name_with_owner: "nocoo/baseline", open_issue_count: 90, health: "watch" },
		],
	});
	expect(snapshotRows()).toEqual(before);
	expect(await githubHitCount()).toBe(countBefore);
});

it("includes baseline and missing repositories in all and starred freshness", async () => {
	for (const resource of ["issues", "prs", "repos"]) {
		for (const scope of ["all", "starred"]) {
			const result = (await (await machine(`${resource}?scope=${scope}`)).json()) as {
				fetchedAt: string;
				freshness: SnapshotFreshness;
				data: { pull_requests?: { number: number }[] };
			};
			expect(result.freshness).toEqual({
				oldestAt: resource === "repos" ? catalogAt : baseline,
				latestAt: latest,
				total: scope === "all" ? 4 : 2,
				missing: resource !== "repos" && scope === "all" ? 2 : 0,
			});
			expect(result.fetchedAt).toBe(result.freshness.latestAt);
			if (resource === "prs")
				expect(result.data.pull_requests).toContainEqual(expect.objectContaining({ number: 40 }));
		}
	}
});

it("returns 409 for mismatched or missing canonical streams and hides expired publication rates", async () => {
	const countBefore = await githubHitCount();
	const resourceWhere = `account_id=${quote(account)} AND stream='commits' AND repo_id=(SELECT repo_id FROM refresh_catalog WHERE account_id=${quote(account)} AND repo='nocoo/recovered')`;
	const origRes = rows(`SELECT payload FROM refresh_resources WHERE ${resourceWhere}`)[0]?.payload;
	const origFactory = rows(
		`SELECT payload FROM refresh_snapshots WHERE account_id=${quote(account)} AND kind='factory'`,
	)[0]?.payload;
	if (typeof origRes !== "string" || typeof origFactory !== "string")
		throw new Error("saved fixture missing");
	try {
		rows(
			`UPDATE refresh_resources SET payload=json_set(payload,'$.runId','another-run') WHERE ${resourceWhere};`,
		);
		expect(
			await (await machine("factory/repos/nocoo/recovered/commits", 409)).json(),
		).toMatchObject({
			error: {
				code: "snapshot_missing",
				message: "immutable source version mismatch; refresh this repository",
			},
		});
		const fresh = {
			remaining: 400,
			resetAt: new Date(Date.now() + 3_600_000).toISOString(),
			resource: "graphql",
			observedAt: new Date(Date.now() - 60_000).toISOString(),
		};
		rows(
			`UPDATE refresh_snapshots SET payload=json_set(payload,'$.rate',json(${quote(JSON.stringify(fresh))})) WHERE account_id=${quote(account)} AND kind='factory'`,
		);
		expect(await (await machine("factory")).json()).toMatchObject({ data: { rate: fresh } });
		expect(await (await browserApi("factory")).json()).toMatchObject({ rate: fresh });
		const stale = { ...fresh, resetAt: new Date(Date.now() - 1_000).toISOString() };
		rows(
			`UPDATE refresh_snapshots SET payload=json_set(payload,'$.rate',json(${quote(JSON.stringify(stale))})) WHERE account_id=${quote(account)} AND kind='factory'`,
		);
		expect(await (await machine("factory")).json()).toMatchObject({ data: { rate: null } });
		expect(await githubHitCount()).toBe(countBefore);
	} finally {
		rows(
			`UPDATE refresh_resources SET payload=${quote(origRes)} WHERE ${resourceWhere}; UPDATE refresh_snapshots SET payload=${quote(origFactory)} WHERE account_id=${quote(account)} AND kind='factory';`,
		);
	}
});

it("keeps machine and browser CI verdicts identical over saved HTTP data", async () => {
	const report = ((await (await machine("ci")).json()) as { data: CiReport }).data;
	expect(report.repos.find((r) => r.repo === "nocoo/recovered")?.verdict).toBe("flaky");
	expect(report.repos.find((r) => r.repo === "nocoo/baseline")?.verdict).toBe("idle");
	expect(report.repos.find((r) => r.repo === "nocoo/missing")).toMatchObject({
		verdict: "unknown",
		release: { pipeline: "none" },
	});
	expect(report.totals).toMatchObject({
		brokenWorkflows: 1,
		brokenRepos: 1,
		flakyWorkflows: 2,
		flakyRepos: 1,
		idleWorkflows: 1,
		idleRepos: 1,
	});
	const browserReport = (await (await browserApi("ci")).json()) as CiReport;
	expect(browserReport.totals).toEqual(report.totals);
});

it("revalidates private sources over HTTP with ETag, auth precedence and zero GET writes", async () => {
	const before = snapshotRows();
	const tokenSql = `SELECT * FROM api_tokens WHERE account_id=${quote(account)} ORDER BY id`;
	const tokensBefore = rows(tokenSql);
	const full = await machine("sources");
	expect(full.headers.get("server-timing")).toMatch(/d1_1;dur=\d+\.\d{2}/);
	const tag = full.headers.get("etag");
	expect(tag).toMatch(/^"[a-f0-9]{64}"$/);
	if (!tag) throw new Error("missing etag");
	const conditional = (match: string, path = "sources", tok: string | null = bearer) =>
		machineApi(`v1/accounts/${account}/${path}`, tok, "GET", undefined, { "If-None-Match": match });
	for (const match of [tag, `W/${tag}`, "*"]) {
		const res = await conditional(match);
		expect(res.status).toBe(304);
		expect(await res.text()).toBe("");
		expect(res.headers.get("etag")).toBe(tag);
		expect(res.headers.get("cache-control")).toBe("private, no-store");
		expect(res.headers.get("vary")).toBe("Authorization");
	}
	expect((await conditional('"unmatched"')).status).toBe(200);
	expect((await conditional(tag, "sources?repository=NOCOO%2FRECOVERED")).status).toBe(200);
	expect((await conditional("*", "sources", null)).status).toBe(401);
	expect((await conditional("*", "sources", "invalid")).status).toBe(401);
	expect((await conditional("*", "sources?x=1")).status).toBe(400);
	expect(
		(
			await machineApi("v1/accounts/other/sources", bearer, "GET", undefined, {
				"If-None-Match": "*",
			})
		).status,
	).toBe(403);
	expect(snapshotRows()).toEqual(before);
	expect(rows(tokenSql)).toEqual(tokensBefore);
});
