import { afterAll, beforeAll, expect, it } from "bun:test";
import type { FactorySnapshot } from "../../apps/web/src/lib/factory-types";
import { factoryFixture } from "../fixtures/factory-snapshot";
import {
	browserApi,
	githubHitCount,
	insertAccountSql,
	machineApi,
	mintTokenSql,
	quote,
	randomAccountId,
	randomBearer,
	localD1Rows as rows,
	savedSnapshotSql,
} from "./harness";

const account = randomAccountId();
const bearer = randomBearer();
const at = "2026-10-18T00:00:00.000Z";
const publication = factoryFixture();
let originalActive: string | null = null;
let seeded = false;

const snapshot = (kind: string, value: object) => savedSnapshotSql(account, kind, { ...value }, at);

beforeAll(() => {
	originalActive = (rows("SELECT id FROM accounts WHERE is_active=1")[0]?.id as string) ?? null;
	const repo = publication.repos[0];
	if (!repo) throw new Error("factory fixture missing");
	publication.account_id = account;
	publication.status = "complete";
	publication.runId = `publication-${account}`;
	publication.publication = { runId: publication.runId, mixed: true, publishedAt: at };
	publication.window = { since: "2026-07-20T00:00:00.000Z", until: at };
	publication.repos = ["nocoo/app", "nocoo/disabled", "nocoo/removed"].map((name) => ({
		...repo,
		id: `R_${name}`,
		name,
		observation: {
			version: `repository-${account}`,
			window: publication.window,
			refreshedAt: "2026-10-17T00:00:00.000Z",
			source: "legacy",
		},
	}));
	publication.inventory.excluded = [{ name: "nocoo/removed", reason: "archived" }];
	const counts = [48, 350, 329, 209, 298, 375];
	publication.contribution = {
		days: Array.from({ length: 90 }, (_, index) => ({
			date: new Date(Date.UTC(2026, 6, 20 + index)).toISOString().slice(0, 10),
			count: index < 84 ? index % 7 : (counts[index - 84] as number),
		})),
		total: 1861,
		restricted: 71,
		fetchedAt: at,
	};
	publication.contributionObservation = {
		version: `calendar-${account}`,
		window: publication.window,
		fetchedAt: at,
	};
	const now = new Date().toISOString();
	seeded = true;
	rows(
		[
			"UPDATE accounts SET is_active=0 WHERE is_active=1;",
			insertAccountSql(account, "nocoo", now, true),
			mintTokenSql(account, bearer, ["observations:read"], "fc", now),
			snapshot("repos", {
				repos: [{ name_with_owner: "nocoo/app" }, { name_with_owner: "nocoo/disabled" }],
				fetched_at: at,
				truncated: false,
			}),
			snapshot(`factory:v:${publication.runId}`, publication),
			`INSERT INTO repo_stars(account_id,repo) VALUES(${quote(account)},'NOCOO/APP'),(${quote(account)},'nocoo/removed');`,
		].join("\n"),
	);
});

afterAll(() => {
	if (!seeded) return;
	rows(
		`DELETE FROM accounts WHERE id=${quote(account)};${originalActive ? `UPDATE accounts SET is_active=1 WHERE id=${quote(originalActive)};` : ""}`,
	);
});

it.each(["complete", "pending", "unavailable"] as const)(
	"preserves all 90 saved calendar days and %s provenance over read-only factory HTTP",
	async (status) => {
		publication.contributionStatus = status;
		rows(snapshot("factory", publication));
		const stateSql = `SELECT kind,payload,fetched_at FROM refresh_snapshots WHERE account_id=${quote(account)} ORDER BY kind; SELECT * FROM api_tokens WHERE account_id=${quote(account)}; SELECT * FROM accounts ORDER BY id;`;
		const before = rows(stateSql);
		const countBefore = await githubHitCount();
		for (const machine of [false, true]) {
			for (const selector of ["", "?scope=all", "?scope=starred"]) {
				const response = machine
					? await machineApi(`v1/accounts/${account}/factory${selector}`, bearer)
					: await browserApi(`factory${selector}`);
				expect(response.status).toBe(200);
				const body = await response.json();
				const data = (machine ? (body as { data: FactorySnapshot }).data : body) as FactorySnapshot;
				const starred = selector === "?scope=starred";
				expect(data.repos.map((repo) => repo.name)).toEqual(
					!starred ? ["nocoo/app", "nocoo/disabled"] : ["nocoo/app"],
				);
				expect(data.inventory.excluded).toEqual([]);
				expect(data.window).toEqual(publication.window);
				expect(data.publication).toEqual(publication.publication);
				if (starred) {
					expect(data.contribution).toBeNull();
					expect(data.contributionExcluded).toBe(true);
					expect(data.contributionStatus).toBe("unavailable");
					expect(data).not.toHaveProperty("contributionObservation");
				} else {
					expect(data.contribution).toEqual(publication.contribution);
					expect(data.contribution?.days).toHaveLength(90);
					expect(data.contribution?.days.slice(-6).map((day) => day.count)).toEqual([
						48, 350, 329, 209, 298, 375,
					]);
					expect(data.contributionStatus).toBe(status);
					expect(data.contributionObservation).toEqual(publication.contributionObservation);
					expect(data).not.toHaveProperty("contributionExcluded");
				}
				if (machine)
					expect(body).toMatchObject({
						sourceVersion: publication.runId,
						source: { publicationId: publication.runId },
					});
			}
		}
		expect(rows(stateSql)).toEqual(before);
		expect(await githubHitCount()).toBe(countBefore);
	},
);
