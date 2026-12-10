import type { ActivityRun } from "../apps/web/src/lib/activity-types";
import type {
	FactoryCoverage,
	FactoryDay,
	FactoryEvent,
	FactoryRepo,
	FactorySnapshot,
	FactoryStreamData,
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

const ACCOUNT_ID = "acc_demo_local_000001";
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
	inventoryComplete?: boolean,
): FactoryCoverage => ({
	status,
	pages: status === "complete" ? 1 : 0,
	fetchedAt,
	source: "unified_refresh",
	reason: status === "unavailable" ? "dependency_analysis_unavailable" : null,
	observed,
	completeWindows: status === "complete" ? [window] : [],
	...(inventoryComplete === undefined ? {} : { inventoryComplete }),
});

export function buildLocalSeedSql(now = new Date()): string {
	const today = isoDay(now.getTime() + 8 * 3_600_000);
	const todayMs = Date.parse(`${today}T00:00:00Z`);
	const yesterday = isoDay(todayMs - DAY_MS);
	const sinceDay = isoDay(todayMs - 30 * DAY_MS);
	const windowEndMs = Date.parse(shanghaiStart(today));
	const window = {
		since: shanghaiStart(sinceDay),
		until: new Date(windowEndMs - 1).toISOString(),
		timezone: TZ,
	};
	const fetchedAt = now.toISOString();
	const tokenExpiresAt = new Date(todayMs + 30 * DAY_MS).toISOString();
	const stmts: string[] = [
		`INSERT INTO accounts (id, login, avatar_url, token_ciphertext, token_last4, key_version, scopes, capabilities, is_active, created_at, updated_at, last_used_at) VALUES (${sqlStr(ACCOUNT_ID)}, ${sqlStr(LOGIN)}, 'https://avatars.githubusercontent.com/u/100001?v=4', 'local-demo-placeholder', 'demo', 1, 'repo, read:org, read:user, notifications', '{"notifications":true,"security":true}', 1, ${sqlStr(new Date(todayMs - 120 * DAY_MS).toISOString())}, ${sqlStr(fetchedAt)}, ${sqlStr(fetchedAt)});`,
		`INSERT INTO api_tokens (id, account_id, token_hash, label, scopes, creator, created_at, expires_at, revoked_at, last_used_at) VALUES ('tok_demo_local_bot', ${sqlStr(ACCOUNT_ID)}, '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef', 'Demo Bot', '["observations:read","agent:read","agent:write"]', 'dev@local', ${sqlStr(new Date(todayMs - 5 * DAY_MS).toISOString())}, ${sqlStr(tokenExpiresAt)}, NULL, ${sqlStr(new Date(windowEndMs - 2 * 3_600_000).toISOString())});`,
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

	REPOS.forEach((spec, i) => {
		const isPrivate = spec.flags.includes("p");
		const isFork = spec.flags.includes("f");
		const isArchived = spec.flags.includes("a");
		const starred = spec.flags.includes("s");
		const full = `${LOGIN}/${spec.name}`;
		const repoId = `R_demo_${String(i + 1).padStart(3, "0")}`;
		const idKey = `gh:${repoId}`;
		const createdAt = new Date(todayMs - (240 + i * 18) * DAY_MS).toISOString();
		const pushedAt = new Date(
			windowEndMs - spec.pushed * DAY_MS - (i + 1) * 3_600_000,
		).toISOString();
		const openIssues = isArchived ? 0 : (i % 3) + 2;
		const openPrs = isArchived ? 0 : (i % 2) + 1;
		const stargazers = 18 + ((i * 17) % 140);
		const forks = 2 + ((i * 5) % 24);

		const repoRow = {
			id: repoId,
			name_with_owner: full,
			name: spec.name,
			owner_login: LOGIN,
			description: spec.desc,
			stargazer_count: stargazers,
			fork_count: forks,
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
		let prOpenedTotal = 0;
		let issueOpenedTotal = 0;
		let issueClosed = 0;
		for (let d = 0; d < 30; d++) {
			const c =
				spec.commits > 0 && (d + i) % 3 === 0 ? Math.max(1, Math.round(spec.commits / 10)) : 0;
			const ok =
				spec.ci === "none" ? 0 : spec.ci === "failing" ? (d % 5 === 0 ? 1 : 0) : c > 0 ? 1 : 0;
			const fail =
				spec.ci === "failing" ? (d % 2 === 0 ? 1 : 0) : spec.ci === "flaky" && d % 7 === 0 ? 1 : 0;
			const merged = c > 0 && d % 6 === 0 ? 1 : 0;
			const openedPr = merged + (d === 27 && openPrs > 1 ? 1 : 0);
			const closed = c > 0 && d % 7 === 0 ? 1 : 0;
			const openedIssue = !isArchived && d % 8 === 0 ? 1 : 0;
			ciSuccess += ok;
			ciFailure += fail;
			prMerged += merged;
			prOpenedTotal += openedPr;
			issueOpenedTotal += openedIssue;
			issueClosed += closed;
			days[isoDay(todayMs - (30 - d) * DAY_MS)] = {
				commits: c,
				issueOpened: openedIssue,
				issueClosed: closed,
				prOpened: openedPr,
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
			created_at: new Date(windowEndMs - (n + 2) * DAY_MS).toISOString(),
			updated_at: new Date(windowEndMs - (n + 1) * 6 * 3_600_000).toISOString(),
			author_login: LOGIN,
			labels: [{ name: n === 0 ? "bug" : "enhancement", color: n === 0 ? "d73a4a" : "0e8a16" }],
			comments_count: n + 1,
		}));
		const repoPrs = Array.from({ length: openPrs }, (_, n) => ({
			name_with_owner: full,
			number: 200 + i * 10 + n,
			title: `feat(${spec.name}): tighten snapshot pipeline${n > 0 ? ` (#${n + 1})` : ""}`,
			url: `https://github.com/${full}/pull/${200 + i * 10 + n}`,
			created_at: new Date(windowEndMs - (n + 2) * DAY_MS).toISOString(),
			updated_at: new Date(windowEndMs - (n + 1) * 4 * 3_600_000).toISOString(),
			author_login: LOGIN,
			is_draft: i % 4 === 0 && n === 0,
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
							id: 900_000 + i * 2,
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
							updated_at: new Date(Date.parse(pushedAt) + (42 + i * 9) * 1000).toISOString(),
							run_started_at: pushedAt,
							duration_s: 42 + i * 9,
							html_url: `https://github.com/${full}/actions/runs/${900_000 + i * 2}`,
							actor: LOGIN,
							path: ".github/workflows/ci.yml",
						},
						{
							id: 900_000 + i * 2 + 1,
							workflow_id: 200 + i,
							workflow_name: "Deploy",
							event: "push",
							head_branch: "main",
							head_sha: `a1b2c3d${String(i).padStart(2, "0")}`,
							is_default_branch: true,
							status: "completed",
							conclusion: spec.ci === "flaky" ? "failure" : "success",
							run_attempt: 1,
							created_at: new Date(Date.parse(pushedAt) - 3_600_000).toISOString(),
							updated_at: new Date(Date.parse(pushedAt) - 3_540_000).toISOString(),
							run_started_at: new Date(Date.parse(pushedAt) - 3_600_000).toISOString(),
							duration_s: 60,
							html_url: `https://github.com/${full}/actions/runs/${900_000 + i * 2 + 1}`,
							actor: LOGIN,
							path: ".github/workflows/deploy.yml",
						},
					];

		const releaseAt = new Date(windowEndMs - 4 * DAY_MS).toISOString();
		const repoReleaseEvents: FactoryEvent[] = spec.rel
			? [
					{
						id: `rel-${i}`,
						title: `v0.${10 + i}.0`,
						tag_name: `v0.${10 + i}.0`,
						url: `https://github.com/${full}/releases/tag/v0.${10 + i}.0`,
						at: releaseAt,
						createdAt: releaseAt,
						closedAt: null,
						mergedAt: null,
						author: LOGIN,
						state: "published",
					},
				]
			: [];
		const repoReleaseRows = Array.from({ length: spec.rel }, (_, n) => ({
			id: 500_000 + i * 10 + n,
			tag_name: `v0.${10 + i - n}.0`,
			name: `v0.${10 + i - n}.0`,
			html_url: `https://github.com/${full}/releases/tag/v0.${10 + i - n}.0`,
			draft: false,
			prerelease: n === spec.rel - 1 && spec.rel > 2,
			published_at: new Date(windowEndMs - (4 + n * 9) * DAY_MS).toISOString(),
		}));

		const factoryRepo: FactoryRepo = {
			id: repoId,
			name: full,
			url: `https://github.com/${full}`,
			description: spec.desc,
			language: spec.lang,
			languages: [
				{ name: spec.lang, bytes: spec.kb * 90 },
				...(spec.lang !== "Shell" ? [{ name: "Shell", bytes: Math.round(spec.kb * 12) }] : []),
			],
			languageBytes: spec.kb * 102,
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
				issueOpened: issueOpenedTotal,
				issueClosed,
				prOpened: prOpenedTotal,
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
				issues: cov(fetchedAt, openIssues + issueClosed, window, "complete", true),
				prs: cov(fetchedAt, openPrs + prMerged, window, "complete", true),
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

		const mergedPrEvent: FactoryEvent[] =
			prMerged > 0
				? [
						{
							id: String(300 + i * 10),
							title:
								i % 2 === 0
									? `chore(deps): bump vitest in ${spec.name}`
									: `fix(${spec.name}): guard empty window`,
							url: `https://github.com/${full}/pull/${300 + i * 10}`,
							at: new Date(windowEndMs - 2 * DAY_MS).toISOString(),
							createdAt: new Date(windowEndMs - 3 * DAY_MS).toISOString(),
							closedAt: new Date(windowEndMs - 2 * DAY_MS).toISOString(),
							mergedAt: new Date(windowEndMs - 2 * DAY_MS).toISOString(),
							author: i % 2 === 0 ? "dependabot[bot]" : LOGIN,
							merged_by: LOGIN,
							base_ref: "main",
							bot: i % 2 === 0,
							dependency: i % 2 === 0,
							state: "merged",
							review: "APPROVED",
						},
					]
				: [];

		const closedIssueEvent: FactoryEvent[] =
			issueClosed > 0
				? [
						{
							id: String(400 + i * 10),
							title: `Close stale cleanup in ${spec.name}`,
							url: `https://github.com/${full}/issues/${400 + i * 10}`,
							at: new Date(windowEndMs - 3 * DAY_MS).toISOString(),
							createdAt: new Date(windowEndMs - 5 * DAY_MS).toISOString(),
							closedAt: new Date(windowEndMs - 3 * DAY_MS).toISOString(),
							mergedAt: null,
							author: LOGIN,
							closed_by: LOGIN,
							state_reason: "completed",
							labels: ["chore"],
							state: "closed",
						},
					]
				: [];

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
			issues: [
				...repoIssues.map((it) => ({
					id: String(it.number),
					title: it.title,
					url: it.url,
					at: it.updated_at,
					createdAt: it.created_at,
					closedAt: null,
					mergedAt: null,
					author: LOGIN,
					labels: it.labels.map((label) => label.name),
					state: "open",
				})),
				...closedIssueEvent,
			],
			prs: [
				...repoPrs.map((it) => ({
					id: String(it.number),
					title: it.title,
					url: it.url,
					at: it.updated_at,
					createdAt: it.created_at,
					closedAt: null,
					mergedAt: null,
					author: LOGIN,
					base_ref: "main",
					bot: false,
					dependency: false,
					state: "open",
					review: it.review_decision,
				})),
				...mergedPrEvent,
			],
			actions: repoRuns.map(({ is_default_branch: _ignored, ...run }) => ({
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
				activityRun: run,
			})),
			releases: repoReleaseEvents,
			alerts: repoAlerts.map((a, idx) => ({
				id: `al-${i}-${idx}`,
				title: a.summary,
				url: a.url,
				at: new Date(windowEndMs - DAY_MS).toISOString(),
				createdAt: new Date(windowEndMs - DAY_MS).toISOString(),
				closedAt: null,
				mergedAt: null,
				author: null,
				state: "open",
				severity: a.severity,
			})),
		};
		for (const [stream, items] of Object.entries(streams)) {
			const data: FactoryStreamData = {
				runId: RUN_ID,
				items,
				next: null,
				ranges: [window],
				coverage: factoryRepo.coverage[stream as FactoryStreamName],
			};
			stmts.push(
				`INSERT INTO refresh_resources (account_id, repo_id, stream, payload, content_meta) VALUES (${sqlStr(ACCOUNT_ID)}, ${sqlStr(repoId)}, ${sqlStr(stream)}, ${sqlJson(data)}, NULL);`,
			);
		}
		const depCount = repoAlerts.filter((a) => a.source === "dependabot").length;
		const csCount = repoAlerts.filter((a) => a.source === "code_scanning").length;
		const trafficPoints = Array.from({ length: 14 }, (_, d) => ({
			timestamp: new Date(windowEndMs - (14 - d) * DAY_MS).toISOString(),
			count: 14 + ((i * 7 + d * 5) % 45),
			uniques: 6 + ((i * 3 + d * 2) % 18),
		}));
		const clonePoints = Array.from({ length: 14 }, (_, d) => ({
			timestamp: new Date(windowEndMs - (14 - d) * DAY_MS).toISOString(),
			count: 4 + ((i * 3 + d * 2) % 16),
			uniques: 2 + ((i + d) % 8),
		}));

		snap(`repo:${full}:details`, {
			fetched_at: fetchedAt,
			truncated: false,
			description: spec.desc,
			homepage: isPrivate ? null : `https://${spec.name}.hexly.ai`,
			default_branch: "main",
			license: isPrivate ? null : "MIT",
			is_archived: isArchived,
			open_issue_count: openIssues,
			stargazer_count: stargazers,
			fork_count: forks,
			pushed_at: pushedAt,
			url: `https://github.com/${full}`,
		});
		snap(`repo:${full}:issues`, { fetched_at: fetchedAt, truncated: false, issues: repoIssues });
		snap(`repo:${full}:prs`, { fetched_at: fetchedAt, truncated: false, pull_requests: repoPrs });
		snap(`repo:${full}:actions`, {
			repo_id: repoId,
			fetched_at: fetchedAt,
			truncated: false,
			coverage: factoryRepo.coverage.actions,
			runs: repoRuns.map((run) => ({
				id: run.id,
				name: run.workflow_name,
				html_url: run.html_url,
				status: run.status,
				conclusion: run.conclusion,
				event: run.event ?? "push",
				head_branch: run.head_branch,
				created_at: run.created_at ?? pushedAt,
				updated_at: run.updated_at ?? pushedAt,
			})),
		});
		snap(`repo:${full}:releases`, {
			fetched_at: fetchedAt,
			truncated: false,
			releases: repoReleaseRows,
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
		snap(`repo:${full}:traffic`, {
			fetched_at: fetchedAt,
			truncated: false,
			forbidden: false,
			views: {
				count: trafficPoints.reduce((sum, p) => sum + p.count, 0),
				uniques: trafficPoints.reduce((sum, p) => sum + p.uniques, 0),
				points: trafficPoints,
			},
			clones: {
				count: clonePoints.reduce((sum, p) => sum + p.count, 0),
				uniques: clonePoints.reduce((sum, p) => sum + p.uniques, 0),
				points: clonePoints,
			},
		});
		snap(`repo:${full}:languages`, {
			fetched_at: fetchedAt,
			truncated: false,
			languages: Object.fromEntries(factoryRepo.languages.map((lang) => [lang.name, lang.bytes])),
		});
		snap(`repo:${full}:contributors`, {
			fetched_at: fetchedAt,
			truncated: false,
			contributors: [
				{
					login: LOGIN,
					avatar_url: "https://avatars.githubusercontent.com/u/100001?v=4",
					html_url: `https://github.com/${LOGIN}`,
					contributions: spec.commits * 3 + 12,
				},
				{
					login: "dependabot[bot]",
					avatar_url: "https://avatars.githubusercontent.com/in/29110?v=4",
					html_url: "https://github.com/apps/dependabot",
					contributions: 4 + (i % 5),
				},
			],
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
	const notifications = REPOS.slice(0, 6).map((spec, i) => ({
		id: String(7_000_000 + i),
		name_with_owner: `${LOGIN}/${spec.name}`,
		unread: i < 3,
		reason: i % 2 === 0 ? "review_requested" : "ci_activity",
		updated_at: new Date(windowEndMs - i * DAY_MS).toISOString(),
		title:
			i % 2 === 0 ? `Review requested on ${spec.name}` : `CI workflow completed on ${spec.name}`,
		url: `https://github.com/${LOGIN}/${spec.name}/pull/${200 + i}`,
	}));

	snap("factory", factorySnapshot);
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
		[RUN_ID, yesterday, today, 64] as const,
		["run_demo_20261116_0300", isoDay(todayMs - 2 * DAY_MS), yesterday, 58] as const,
	].map(([id, since, until, requests]) => {
		const startMs = Date.parse(`${until}T03:00:00+08:00`);
		const aEndMs = startMs + 4_000;
		const repoTimings = starredNames.map((repo, idx) => ({
			repo,
			startedAt: new Date(aEndMs + idx * 5_000).toISOString(),
			finishedAt: new Date(aEndMs + (idx + 1) * 5_000).toISOString(),
			attempts: 1,
		}));
		const finishAt = new Date(aEndMs + starredNames.length * 5_000).toISOString();
		return {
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
			createdAt: new Date(startMs).toISOString(),
			updatedAt: finishAt,
			finishedAt: finishAt,
			timings: {
				queuedAt: new Date(startMs).toISOString(),
				a: {
					startedAt: new Date(startMs).toISOString(),
					finishedAt: new Date(aEndMs).toISOString(),
					attempts: 1,
					reused: false,
				},
				repos: repoTimings,
			},
		};
	});
	for (const run of runs) {
		stmts.push(
			`INSERT INTO refresh_runs (id, account_id, status, trigger, schedule_day, payload, created_at, updated_at) VALUES (${sqlStr(run.id)}, ${sqlStr(ACCOUNT_ID)}, ${sqlStr(run.status)}, ${sqlStr(run.trigger)}, ${sqlStr(run.params.until)}, ${sqlJson(run)}, ${sqlStr(run.createdAt)}, ${sqlStr(run.updatedAt)});`,
		);
	}
	return `${stmts.join("\n")}\n`;
}
