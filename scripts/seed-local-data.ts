import type { ActivityRun, ActivitySnapshot } from "../apps/web/src/lib/activity-types";
import type {
	FactoryCoverage,
	FactoryDay,
	FactoryEvent,
	FactoryRepo,
	FactorySnapshot,
	FactoryStreamName,
} from "../apps/web/src/lib/factory-types";
import type { RefreshRun } from "../apps/web/src/lib/refresh-types";

type RepoSpec = {
	name: string;
	desc: string;
	lang: string;
	topics: string[];
	flags: string; // p=private, f=fork, a=archived, s=starred
	cat: "app" | "docs-vault" | "profile" | "repro" | "derivative";
	kb: number;
	pushed: number;
	commits: number;
	ci: "healthy" | "flaky" | "failing" | "none";
	rel: number;
	alerts: number;
};

const ACCOUNT_ID = "acc_demo_local";
const LOGIN = "alexchen";
const TZ = "Asia/Shanghai";
const RUN_ID = "run_demo_20261117_0300";
const DAY_MS = 86_400_000;

const r = (
	name: string,
	desc: string,
	lang: string,
	topics: string,
	flags: string,
	cat: RepoSpec["cat"],
	kb: number,
	pushed: number,
	commits: number,
	ci: RepoSpec["ci"],
	rel: number,
	alerts: number,
): RepoSpec => ({
	name,
	desc,
	lang,
	topics: topics.split(" "),
	flags,
	cat,
	kb,
	pushed,
	commits,
	ci,
	rel,
	alerts,
});

const REPOS: readonly RepoSpec[] = [
	r(
		"giraffe-console",
		"GitHub console on Workers & Basalt",
		"TypeScript",
		"workers react github",
		"s",
		"app",
		4820,
		0,
		46,
		"healthy",
		4,
		1,
	),
	r(
		"basalt-kit",
		"Design tokens and accessible React primitives",
		"TypeScript",
		"design-system react ui",
		"s",
		"app",
		3120,
		1,
		32,
		"healthy",
		3,
		0,
	),
	r(
		"herdr-daemon",
		"Terminal multiplexer and agent supervisor",
		"Go",
		"cli go agents",
		"s",
		"app",
		2640,
		0,
		28,
		"flaky",
		2,
		1,
	),
	r(
		"edge-kv-router",
		"Edge request router backed by D1 and KV",
		"TypeScript",
		"workers edge",
		"ps",
		"app",
		1480,
		2,
		19,
		"healthy",
		2,
		0,
	),
	r(
		"vault-notes",
		"Encrypted markdown knowledge base",
		"Markdown",
		"notes markdown",
		"ps",
		"docs-vault",
		6900,
		0,
		25,
		"none",
		0,
		0,
	),
	r(
		"nmem-cli",
		"Local semantic memory index using SQLite FTS5",
		"Rust",
		"rust sqlite cli",
		"s",
		"app",
		2210,
		3,
		14,
		"healthy",
		1,
		0,
	),
	r(
		"caddy-fleet",
		"Declarative local HTTPS proxy and mkcert",
		"Shell",
		"caddy tls devops",
		"ps",
		"app",
		640,
		4,
		11,
		"failing",
		1,
		2,
	),
	r(
		"py-eval-harness",
		"Deterministic prompt and tool benchmark runner",
		"Python",
		"python evals llm",
		"s",
		"app",
		1840,
		1,
		22,
		"flaky",
		2,
		0,
	),
	r(
		"swift-menubar-pulse",
		"macOS menu bar monitor for CI pipelines",
		"Swift",
		"macos swiftui",
		"s",
		"app",
		1290,
		6,
		9,
		"healthy",
		1,
		0,
	),
	r(
		"alexchen",
		"GitHub profile README and portfolio",
		"Markdown",
		"profile",
		"",
		"profile",
		240,
		12,
		3,
		"none",
		0,
		0,
	),
	r(
		"wrangler-do-repro",
		"Minimal Durable Object alarm repro",
		"TypeScript",
		"workers repro",
		"f",
		"repro",
		320,
		21,
		2,
		"none",
		0,
		0,
	),
	r(
		"legacy-rss-reader",
		"Archived feed aggregator",
		"Go",
		"rss archived",
		"a",
		"derivative",
		980,
		95,
		0,
		"none",
		0,
		0,
	),
];

const sqlStr = (v: string | null) => (v === null ? "NULL" : `'${v.replaceAll("'", "''")}'`);
const sqlJson = (v: unknown) => sqlStr(JSON.stringify(v));
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const shanghaiStart = (day: string) => new Date(`${day}T00:00:00+08:00`).toISOString();

const cov = (
	fetchedAt: string,
	observed: number,
	window: { since: string; until: string; timezone: string },
	status: FactoryCoverage["status"] = "complete",
): FactoryCoverage => ({
	status,
	pages: status === "complete" ? 1 : 0,
	fetchedAt,
	source: "unified_refresh",
	reason: status === "unavailable" ? "dependency_analysis_unavailable" : null,
	observed,
	completeWindows: status === "complete" ? [window] : [],
});

export function buildLocalSeedSql(now = new Date()): string {
	const today = isoDay(now.getTime() + 8 * 3_600_000);
	const todayMs = Date.parse(`${today}T00:00:00Z`);
	const yesterday = isoDay(todayMs - DAY_MS);
	const sinceDay = isoDay(todayMs - 29 * DAY_MS);
	const window = { since: shanghaiStart(sinceDay), until: shanghaiStart(today), timezone: TZ };
	const fetchedAt = now.toISOString();
	const priorFetchedAt = new Date(now.getTime() - DAY_MS).toISOString();
	const stmts: string[] = [
		`INSERT INTO accounts (id, login, avatar_url, token_ciphertext, token_last4, key_version, scopes, capabilities, is_active, created_at, updated_at, last_used_at) VALUES (${sqlStr(ACCOUNT_ID)}, ${sqlStr(LOGIN)}, 'https://avatars.githubusercontent.com/u/100001?v=4', 'local-demo-placeholder', 'demo', 1, '["repo","read:org","read:user","notifications"]', '{"notifications":true,"security":true}', 1, ${sqlStr(new Date(todayMs - 120 * DAY_MS).toISOString())}, ${sqlStr(fetchedAt)}, ${sqlStr(fetchedAt)});`,
	];
	const snap = (kind: string, payload: unknown) =>
		stmts.push(
			`INSERT INTO refresh_snapshots (account_id, kind, payload, fetched_at, content_meta) VALUES (${sqlStr(ACCOUNT_ID)}, ${sqlStr(kind)}, ${sqlJson(payload)}, ${sqlStr(fetchedAt)}, NULL);`,
		);

	const catalogRepos: Record<string, unknown>[] = [];
	const factoryRepos: FactoryRepo[] = [];
	const allIssues: Record<string, unknown>[] = [];
	const allPrs: Record<string, unknown>[] = [];
	const allAlerts: {
		name_with_owner: string;
		source: string;
		severity: string;
		summary: string;
		url: string;
	}[] = [];
	const insights: Record<string, unknown>[] = [];
	const activityRepos: ActivitySnapshot["repos"] = [];
	const redRuns: (ActivityRun & { repo: string })[] = [];

	REPOS.forEach((spec, i) => {
		const isPrivate = spec.flags.includes("p");
		const isFork = spec.flags.includes("f");
		const isArchived = spec.flags.includes("a");
		const starred = spec.flags.includes("s");
		const full = `${LOGIN}/${spec.name}`;
		const repoId = `R_demo_${String(i + 1).padStart(3, "0")}`;
		const idKey = `gh:${repoId}`;
		const createdAt = new Date(todayMs - (240 + i * 18) * DAY_MS).toISOString();
		const pushedAt = new Date(todayMs - spec.pushed * DAY_MS).toISOString();
		const openIssues = isArchived ? 0 : (i % 3) + 1;
		const openPrs = isArchived ? 0 : i % 2;

		const repoRow = {
			id: repoId,
			name_with_owner: full,
			name: spec.name,
			owner_login: LOGIN,
			description: spec.desc,
			stargazer_count: 18 + ((i * 17) % 140),
			fork_count: 2 + ((i * 5) % 24),
			open_issue_count: openIssues,
			primary_language: spec.lang,
			pushed_at: pushedAt,
			created_at: createdAt,
			visibility: isPrivate ? "PRIVATE" : "PUBLIC",
			is_private: isPrivate,
			is_archived: isArchived,
			is_fork: isFork,
			url: `https://github.com/${full}`,
			topics: spec.topics,
			default_branch: "main",
			disk_usage_kib: spec.kb,
		};
		catalogRepos.push(repoRow);
		stmts.push(
			`INSERT INTO repo_stars (account_id, repo, starred, source, updated_at, reason) VALUES (${sqlStr(ACCOUNT_ID)}, ${sqlStr(full)}, ${starred ? 1 : 0}, 'owner', ${sqlStr(fetchedAt)}, ${starred ? "'demo_seed'" : "NULL"});`,
			`INSERT INTO refresh_catalog (account_id, repo_id, repo, discovered_day, timezone, payload, fetched_at, active) VALUES (${sqlStr(ACCOUNT_ID)}, ${sqlStr(repoId)}, ${sqlStr(full)}, ${sqlStr(today)}, ${sqlStr(TZ)}, ${sqlJson(repoRow)}, ${sqlStr(fetchedAt)}, 1);`,
			`INSERT INTO repo_meta (account_id, identity_key, created_at, created_at_source, archived_at, archived_at_source, category, category_source, exclusion_reason, exclusion_reason_source, updated_at) VALUES (${sqlStr(ACCOUNT_ID)}, ${sqlStr(idKey)}, ${sqlStr(createdAt)}, 'catalog', NULL, NULL, ${sqlStr(spec.cat)}, 'agent', NULL, NULL, ${sqlStr(fetchedAt)});`,
			`INSERT INTO repo_agent_state (account_id, identity_key, payload, revision, updated_at, updated_by) VALUES (${sqlStr(ACCOUNT_ID)}, ${sqlStr(idKey)}, ${sqlJson({ status: spec.ci === "failing" ? "attention" : "healthy", summary: `${spec.name} synced on main`, next_action: spec.ci === "failing" ? "Fix failing CI workflow" : null })}, ${i + 1}, ${sqlStr(fetchedAt)}, 'local-demo-agent');`,
		);

		const days: Record<string, FactoryDay> = {};
		let ciSuccess = 0;
		let ciFailure = 0;
		let prMerged = 0;
		let issueClosed = 0;
		for (let d = 0; d < 30; d++) {
			const c =
				spec.commits > 0 && (d + i) % 3 === 0 ? Math.max(1, Math.round(spec.commits / 10)) : 0;
			const ok =
				spec.ci === "none" ? 0 : spec.ci === "failing" ? (d % 5 === 0 ? 1 : 0) : c > 0 ? 1 : 0;
			const fail =
				spec.ci === "failing" ? (d % 2 === 0 ? 1 : 0) : spec.ci === "flaky" && d % 7 === 0 ? 1 : 0;
			const merged = c > 0 && d % 6 === 0 ? 1 : 0;
			const closed = c > 0 && d % 8 === 0 ? 1 : 0;
			ciSuccess += ok;
			ciFailure += fail;
			prMerged += merged;
			issueClosed += closed;
			days[isoDay(todayMs - (29 - d) * DAY_MS)] = {
				commits: c,
				issueOpened: d === 27 ? openIssues : 0,
				issueClosed: closed,
				prOpened: d === 28 ? openPrs : merged,
				prMerged: merged,
				prClosed: 0,
				ciSuccess: ok,
				ciFailure: fail,
				releases: spec.rel > 0 && d === 25 ? 1 : 0,
			};
		}

		const repoIssues = Array.from({ length: openIssues }, (_, n) => ({
			name_with_owner: full,
			number: 100 + i * 10 + n,
			title: `Refine ${spec.name} edge case #${n + 1}`,
			url: `https://github.com/${full}/issues/${100 + i * 10 + n}`,
			created_at: new Date(todayMs - (n + 2) * DAY_MS).toISOString(),
			updated_at: new Date(todayMs - n * DAY_MS).toISOString(),
			author_login: LOGIN,
			labels: [{ name: n === 0 ? "bug" : "enhancement", color: n === 0 ? "d73a4a" : "0e8a16" }],
			comments_count: n + 1,
		}));
		const repoPrs = Array.from({ length: openPrs }, (_, n) => ({
			name_with_owner: full,
			number: 200 + i * 10 + n,
			title: `feat(${spec.name}): tighten snapshot pipeline`,
			url: `https://github.com/${full}/pull/${200 + i * 10 + n}`,
			created_at: new Date(todayMs - 2 * DAY_MS).toISOString(),
			updated_at: fetchedAt,
			author_login: LOGIN,
			is_draft: i % 4 === 0,
			review_decision: i % 3 === 0 ? "APPROVED" : "REVIEW_REQUIRED",
			additions: 84 + i * 7,
			deletions: 29 + i * 3,
			base_ref: "main",
			head_ref: `feat/${spec.name}-polish`,
		}));
		const repoAlerts = Array.from({ length: spec.alerts }, (_, n) => ({
			name_with_owner: full,
			source: n === 0 ? "dependabot" : "code_scanning",
			severity: n === 0 ? "high" : "medium",
			summary: `Upgrade transitive dependency in ${spec.name}`,
			url: `https://github.com/${full}/security/dependabot/${n + 1}`,
		}));
		allIssues.push(...repoIssues);
		allPrs.push(...repoPrs);
		allAlerts.push(...repoAlerts);

		const repoRuns: ActivityRun[] =
			spec.ci === "none"
				? []
				: [
						{
							id: 900_000 + i,
							workflow_id: 100 + i,
							workflow_name: "CI",
							event: "push",
							head_branch: "main",
							head_sha: `a1b2c3d${String(i).padStart(2, "0")}`,
							is_default_branch: true,
							status: "completed",
							conclusion: spec.ci === "failing" ? "failure" : "success",
							run_attempt: 1,
							created_at: pushedAt,
							updated_at: pushedAt,
							run_started_at: pushedAt,
							duration_s: 42 + i * 9,
							html_url: `https://github.com/${full}/actions/runs/${900_000 + i}`,
							actor: LOGIN,
							path: ".github/workflows/ci.yml",
						},
					];
		if (spec.ci === "failing" && repoRuns[0]) redRuns.push({ ...repoRuns[0], repo: full });
		const repoReleases: FactoryEvent[] = spec.rel
			? [
					{
						id: `rel-${i}`,
						title: `v0.${10 + i}.0`,
						tag_name: `v0.${10 + i}.0`,
						url: `https://github.com/${full}/releases/tag/v0.${10 + i}.0`,
						at: new Date(todayMs - 4 * DAY_MS).toISOString(),
						createdAt: new Date(todayMs - 4 * DAY_MS).toISOString(),
						closedAt: null,
						mergedAt: null,
						author: LOGIN,
						state: "published",
					},
				]
			: [];

		const factoryRepo: FactoryRepo = {
			id: repoId,
			name: full,
			url: `https://github.com/${full}`,
			description: spec.desc,
			language: spec.lang,
			languages: [{ name: spec.lang, bytes: spec.kb * 90 }],
			languageBytes: spec.kb * 90,
			languagesComplete: true,
			topics: spec.topics,
			private: isPrivate,
			is_fork: isFork,
			is_archived: isArchived,
			branch: "main",
			head: `a1b2c3d${String(i).padStart(2, "0")}`,
			pushedAt,
			diskKiB: spec.kb,
			totalCommits: spec.commits * 4 + 20,
			openIssues,
			closedIssues: issueClosed + 10,
			openPrs,
			closedPrs: 2,
			mergedPrs: prMerged + 8,
			totalReleases: spec.rel,
			metadataAt: fetchedAt,
			stockObservedAt: { issues: fetchedAt, prs: fetchedAt },
			observation: {
				version: RUN_ID,
				refreshedAt: fetchedAt,
				publishedAt: fetchedAt,
				metadataAt: fetchedAt,
				source: "run",
				window,
				collectionWindow: window,
			},
			metrics: {
				commits: spec.commits,
				issueOpened: openIssues,
				issueClosed,
				prOpened: openPrs + prMerged,
				prMerged,
				prClosed: 0,
				ciSuccess,
				ciFailure,
				ciOther: 0,
				ciPending: 0,
				releases: spec.rel,
				agedPrs: spec.ci === "flaky" ? 1 : 0,
				agedIssues: openIssues > 2 ? 1 : 0,
				botOpen: 0,
				botMerged: 1,
				alerts: spec.alerts,
				cycleHours: prMerged > 0 ? [4.5, 9.2] : [],
				days,
				authors: { [LOGIN]: spec.commits },
			},
			coverage: {
				commits: cov(fetchedAt, spec.commits, window),
				issues: cov(fetchedAt, openIssues + issueClosed, window),
				prs: cov(fetchedAt, openPrs + prMerged, window),
				actions: cov(fetchedAt, ciSuccess + ciFailure, window),
				releases: cov(fetchedAt, spec.rel, window),
				alerts: cov(fetchedAt, spec.alerts, window),
				dependencies: cov(fetchedAt, 0, window, "unavailable"),
			},
			dependencies: [],
			manifests: [],
		};
		factoryRepos.push(factoryRepo);
		stmts.push(
			`INSERT INTO refresh_repository_publications (account_id, repo_id, payload, fetched_at) VALUES (${sqlStr(ACCOUNT_ID)}, ${sqlStr(repoId)}, ${sqlJson(factoryRepo)}, ${sqlStr(fetchedAt)});`,
		);

		const streams: Record<Exclude<FactoryStreamName, "dependencies">, FactoryEvent[]> = {
			commits: spec.commits
				? [
						{
							id: `c-${i}`,
							title: `feat(${spec.name}): daily refinement`,
							url: `https://github.com/${full}/commit/a1b2c3d`,
							at: pushedAt,
							createdAt: pushedAt,
							closedAt: null,
							mergedAt: null,
							author: LOGIN,
							state: "committed",
						},
					]
				: [],
			issues: repoIssues.map((it) => ({
				id: String(it.number),
				title: it.title,
				url: it.url,
				at: it.updated_at,
				createdAt: it.created_at,
				closedAt: null,
				mergedAt: null,
				author: LOGIN,
				state: "open",
			})),
			prs: repoPrs.map((it) => ({
				id: String(it.number),
				title: it.title,
				url: it.url,
				at: it.updated_at,
				createdAt: it.created_at,
				closedAt: null,
				mergedAt: null,
				author: LOGIN,
				state: "open",
				review: it.review_decision,
			})),
			actions: repoRuns.map((run) => ({
				id: String(run.id),
				title: run.workflow_name,
				url: run.html_url,
				at: run.updated_at,
				createdAt: run.created_at,
				closedAt: run.updated_at,
				mergedAt: null,
				author: run.actor,
				state: run.status,
				conclusion: run.conclusion,
			})),
			releases: repoReleases,
			alerts: repoAlerts.map((a, idx) => ({
				id: `al-${i}-${idx}`,
				title: a.summary,
				url: a.url,
				at: fetchedAt,
				createdAt: fetchedAt,
				closedAt: null,
				mergedAt: null,
				author: null,
				state: "open",
				severity: a.severity,
			})),
		};
		for (const [stream, items] of Object.entries(streams)) {
			stmts.push(
				`INSERT INTO refresh_resources (account_id, repo_id, stream, payload, content_meta) VALUES (${sqlStr(ACCOUNT_ID)}, ${sqlStr(repoId)}, ${sqlStr(stream)}, ${sqlJson({ items, coverage: factoryRepo.coverage[stream as FactoryStreamName] })}, NULL);`,
			);
		}
		const depCount = repoAlerts.filter((a) => a.source === "dependabot").length;
		const csCount = repoAlerts.filter((a) => a.source === "code_scanning").length;
		snap(`repo:${full}:issues`, { fetched_at: fetchedAt, truncated: false, issues: repoIssues });
		snap(`repo:${full}:prs`, { fetched_at: fetchedAt, truncated: false, pull_requests: repoPrs });
		snap(`repo:${full}:runs`, { fetched_at: fetchedAt, truncated: false, runs: repoRuns });
		snap(`repo:${full}:releases`, {
			fetched_at: fetchedAt,
			truncated: false,
			releases: repoReleases,
		});
		snap(`repo:${full}:security`, {
			fetched_at: fetchedAt,
			truncated: false,
			unavailable: false,
			dependabot_open: depCount,
			code_scanning_open: csCount,
			features: {
				dependabot: { status: "available", reason_code: null, reason: null },
				code_scanning: { status: "available", reason_code: null, reason: null },
			},
		});

		insights.push({
			name_with_owner: full,
			open_issue_count: openIssues,
			days_since_push: spec.pushed,
			health:
				spec.ci === "failing" || spec.alerts > 1 ? "risky" : spec.pushed > 14 ? "watch" : "strong",
			alerts: repoAlerts,
			opportunities: spec.ci === "failing" ? ["ci_unstable"] : [],
		});
		if (starred) {
			const ok = { status: "complete" as const, truncated: false, reason: null };
			activityRepos.push({
				repo: full,
				ci_runs: repoRuns,
				prs: { opened: [], merged: [], closed: [] },
				issues: { opened: [], closed: [] },
				releases: repoReleases,
				commits: { default: spec.commits ? 2 : 0, other: 0, items: [] },
				deploy: { last_success_at: spec.ci === "healthy" ? pushedAt : null, runs: repoRuns },
				snapshot: {
					open_prs: [],
					open_issues: { dependency: [], security: [], other: [] },
					dependabot: depCount,
					code_scanning: csCount,
				},
				coverage: { commits: ok, prs: ok, issues: ok, actions: ok, releases: ok },
			});
		}
	});

	const starredNames = factoryRepos
		.filter((_, i) => REPOS[i]?.flags.includes("s"))
		.map((repo) => repo.name);
	const factorySnapshot: FactorySnapshot = {
		schema: 1,
		account_id: ACCOUNT_ID,
		owner: LOGIN,
		runId: RUN_ID,
		revision: 1,
		leaseUntil: null,
		startedAt: fetchedAt,
		fetched_at: fetchedAt,
		window,
		status: "complete",
		inventory: {
			total: factoryRepos.length,
			scanned: factoryRepos.length,
			complete: true,
			after: null,
			pages: 1,
			excluded: [],
		},
		repos: factoryRepos,
		cursor: { repo: factoryRepos.length, stream: 0 },
		requests: 64,
		rate: { remaining: 4936, resetAt: fetchedAt, resource: "graphql" },
		contribution: null,
		contributionStatus: "complete",
		truncated: false,
	};
	const ok = { status: "complete" as const, truncated: false, reason: null };
	const activitySnapshot: ActivitySnapshot = {
		membership: starredNames,
		account_id: ACCOUNT_ID,
		window: {
			since: shanghaiStart(yesterday),
			until: shanghaiStart(today),
			gap: false,
			first: false,
		},
		runId: RUN_ID,
		previousRunId: "run_demo_20261116_0300",
		fetchedAt,
		repos: activityRepos,
		totals: {
			ci_runs: activityRepos.reduce((n, repo) => n + (repo.ci_runs?.length ?? 0), 0),
			merged_prs: 3,
			dependency_prs: 1,
			other_prs: 2,
			issues_opened: allIssues.length,
			issues_closed: 4,
			releases: 2,
			red_default_branch: redRuns,
		},
		contributions: null,
		coverage: { commits: ok, prs: ok, issues: ok, actions: ok, releases: ok },
		truncated: false,
	};
	const notifications = REPOS.slice(0, 6).map((spec, i) => ({
		id: String(7_000_000 + i),
		name_with_owner: `${LOGIN}/${spec.name}`,
		unread: i < 3,
		reason: i % 2 === 0 ? "review_requested" : "ci_activity",
		updated_at: new Date(todayMs - i * DAY_MS).toISOString(),
		title:
			i % 2 === 0 ? `Review requested on ${spec.name}` : `CI workflow completed on ${spec.name}`,
		url: `https://github.com/${LOGIN}/${spec.name}/pull/${200 + i}`,
	}));

	snap("factory", factorySnapshot);
	snap("activity", activitySnapshot);
	snap("repos", { repos: catalogRepos, fetched_at: fetchedAt, truncated: false });
	snap("issues", { issues: allIssues, fetched_at: fetchedAt, truncated: false });
	snap("prs", { pull_requests: allPrs, fetched_at: fetchedAt, truncated: false });
	snap("insights", {
		account_id: ACCOUNT_ID,
		fetched_at: fetchedAt,
		truncated: false,
		alerts_incomplete: false,
		insights,
	});
	snap("alerts", {
		account_id: ACCOUNT_ID,
		fetched_at: fetchedAt,
		truncated: false,
		unavailable: false,
		dependabot_open: allAlerts.filter((a) => a.source === "dependabot").length,
		code_scanning_open: allAlerts.filter((a) => a.source === "code_scanning").length,
		items: allAlerts,
		features: {
			dependabot: { status: "available", reason_code: null, reason: null },
			code_scanning: { status: "available", reason_code: null, reason: null },
		},
	});
	snap("notifications", { fetched_at: fetchedAt, truncated: false, notifications });

	const runs: RefreshRun[] = [
		[RUN_ID, yesterday, today, fetchedAt, 64] as const,
		[
			"run_demo_20261116_0300",
			isoDay(todayMs - 2 * DAY_MS),
			yesterday,
			priorFetchedAt,
			58,
		] as const,
	].map(([id, since, until, at, requests]) => ({
		id,
		accountId: ACCOUNT_ID,
		params: {
			since,
			until,
			timezone: TZ,
			dimensions: ["commits", "issues", "prs", "actions", "releases", "alerts"],
			force: false,
		},
		trigger: "scheduled",
		status: "completed",
		phase: "done",
		repos: starredNames,
		completedRepos: starredNames.length,
		requests,
		requestBreakdown: {
			total: requests,
			graphql: requests - 20,
			rest: 20,
			a: { graphql: 3, rest: 1 },
			b: { graphql: requests - 23, rest: 19 },
		},
		partialReasons: [],
		partial: false,
		aReused: false,
		cancelRequested: false,
		errorCode: null,
		createdAt: new Date(`${until}T03:00:00+08:00`).toISOString(),
		updatedAt: at,
		finishedAt: at,
	}));
	for (const run of runs) {
		stmts.push(
			`INSERT INTO refresh_runs (id, account_id, status, trigger, schedule_day, payload, created_at, updated_at) VALUES (${sqlStr(run.id)}, ${sqlStr(ACCOUNT_ID)}, ${sqlStr(run.status)}, ${sqlStr(run.trigger)}, ${sqlStr(run.params.until)}, ${sqlJson(run)}, ${sqlStr(run.createdAt)}, ${sqlStr(run.updatedAt)});`,
		);
	}
	return `${stmts.join("\n")}\n`;
}
