import type { FactoryEvent } from "../../../lib/factory-types";
import type { RefreshDay } from "../../../lib/refresh-types";
import { event, type Node, nodes, object, text, toGithubSecond, untilExclusive } from "./model";

const catalogFields = `id name nameWithOwner url description isPrivate isArchived isFork isEmpty pushedAt createdAt diskUsage stargazerCount forkCount visibility owner { login } primaryLanguage { name }`;
const page = `pageInfo { hasNextPage endCursor }`;
const issueFields = `id number title url state createdAt updatedAt closedAt author { login } labels(first:20) { nodes { name color } } comments { totalCount }`;
const prFields = `${issueFields} mergedAt isDraft additions deletions baseRefName headRefName reviewDecision mergeable mergeStateStatus`;

export const accountCatalogQuery = `query RefreshAccount($after:String) {
 viewer { login avatarUrl repositories(first:100,after:$after,affiliations:[OWNER,COLLABORATOR,ORGANIZATION_MEMBER],orderBy:{field:NAME,direction:ASC}) { totalCount ${page} nodes { ${catalogFields} } } }
 rateLimit { remaining resetAt }
}`;
export const contributionCalendarQuery = `query RefreshContributionCalendar($since:DateTime!,$until:DateTime!) {
 viewer { contributionsCollection(from:$since,to:$until) { restrictedContributionsCount contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } } } }
 rateLimit { remaining resetAt }
}`;

export function lifecycleSearchRange(days: RefreshDay[]): string | null {
	const first = days[0];
	const last = days.at(-1);
	if (!first || !last) return null;
	return `${toGithubSecond(first.since)}..${toGithubSecond(untilExclusive(last.until))}`;
}
export const mergedPrSearchQuery = (repo: string, range: string) =>
	`repo:${repo} is:pr is:merged merged:${range}`;
export const openedPrSearchQuery = (repo: string, range: string) =>
	`repo:${repo} is:pr created:${range}`;
export const closedIssueSearchQuery = (repo: string, range: string) =>
	`repo:${repo} is:issue is:closed closed:${range}`;

export function lifecycleSearchFields(needed: string[]) {
	const wantPrs = needed.includes("prs");
	const wantIssues = needed.includes("issues");
	const vars = [
		...(wantPrs ? [",$mergedQuery:String!,$openedQuery:String!"] : []),
		...(wantIssues ? [",$closedQuery:String!"] : []),
	].join("");
	const fields = [
		wantPrs
			? `mergedLifecycle: search(type: ISSUE, query: $mergedQuery, first: 100) { issueCount ${page} nodes { ... on PullRequest { ${prFields} } } }
 openedLifecycle: search(type: ISSUE, query: $openedQuery, first: 100) { issueCount ${page} nodes { ... on PullRequest { ${prFields} } } }`
			: "",
		wantIssues
			? `closedLifecycle: search(type: ISSUE, query: $closedQuery, first: 100) { issueCount ${page} nodes { ... on Issue { ${issueFields} } } }`
			: "",
	].join("\n ");
	return { vars, fields, wantPrs, wantIssues };
}

type LifecycleRaw = { merged: Node[]; opened: Node[]; closed: Node[]; truncated: boolean };
function ingestSearch(connection: Node, target: Node[]) {
	for (const node of nodes(connection.nodes)) if (text(node.id)) target.push(node);
	return object(connection.pageInfo).hasNextPage === true;
}
export function lifecycleFromResponse(data: Node, needed: string[]): LifecycleRaw {
	const merged: Node[] = [];
	const opened: Node[] = [];
	const closed: Node[] = [];
	let truncated = false;
	if (needed.includes("prs")) {
		if (ingestSearch(object(data.mergedLifecycle), merged)) truncated = true;
		if (ingestSearch(object(data.openedLifecycle), opened)) truncated = true;
	}
	if (needed.includes("issues") && ingestSearch(object(data.closedLifecycle), closed))
		truncated = true;
	return { merged, opened, closed, truncated };
}
export function lifecycleEvents(raw: LifecycleRaw, stream: "issues" | "prs"): FactoryEvent[] {
	if (stream === "issues") return raw.closed.map((row) => event(row));
	const byId = new Map<string, Node>();
	for (const row of [...raw.merged, ...raw.opened]) {
		const id = text(row.id);
		if (id) byId.set(id, { ...(byId.get(id) ?? {}), ...row });
	}
	return [...byId.values()].map((row) => event(row));
}
export function mergeLifecycleRaw(into: Map<string, Node>, raw: Node[], stream: "issues" | "prs") {
	for (const row of raw) {
		const id = text(row.id);
		if (!id) continue;
		into.set(id, {
			...(into.get(id) ?? {}),
			...row,
			state: stream === "prs" ? "MERGED" : "CLOSED",
			closedAt: text(row.closedAt),
			mergedAt: text(row.mergedAt),
		});
	}
}
export function dropStaleOpen(inventory: Map<string, Node>, fetchedOpenIds: Set<string>) {
	for (const [itemId, item] of inventory)
		if (item.state === "OPEN" && !fetchedOpenIds.has(itemId)) inventory.delete(itemId);
}

export function repositoryQuery(days: RefreshDay[], needed: string[], lifecycle = false) {
	const releases = needed.includes("releases")
		? `releases(first:100,orderBy:{field:CREATED_AT,direction:DESC}) { totalCount ${page} nodes { id databaseId name tagName url isDraft isPrerelease publishedAt createdAt updatedAt } }`
		: "releases { totalCount }";
	const { vars: lifecycleVars, fields: lifecycleFields } = lifecycle
		? lifecycleSearchFields(needed)
		: { vars: "", fields: "" };
	return `query RefreshRepository($id:ID!${days.map((_, index) => `,$since${index}:GitTimestamp!,$until${index}:GitTimestamp!`).join("")}${lifecycleVars}) {
 node(id:$id) { ... on Repository { ${catalogFields}
 defaultBranchRef { name target { ... on Commit { oid history { totalCount } ${days.map((_, index) => `day${index}:history(since:$since${index},until:$until${index}) { totalCount }`).join(" ")} } } }
 languages(first:100,orderBy:{field:SIZE,direction:DESC}) { totalSize pageInfo { hasNextPage } edges { size node { name } } }
 repositoryTopics(first:100) { nodes { topic { name } } }
 openIssues:issues(states:OPEN) { totalCount } closedIssues:issues(states:CLOSED) { totalCount }
 openPrs:pullRequests(states:OPEN) { totalCount } closedPrs:pullRequests(states:CLOSED) { totalCount } mergedPrs:pullRequests(states:MERGED) { totalCount }
 ${releases}
 ${needed.includes("issues") ? `issues(states:OPEN,first:100,orderBy:{field:UPDATED_AT,direction:DESC}) { ${page} nodes { ${issueFields} } }` : ""}
 ${needed.includes("prs") ? `pullRequests(states:OPEN,first:100,orderBy:{field:UPDATED_AT,direction:DESC}) { ${page} nodes { ${prFields} } }` : ""}
 } } rateLimit { remaining resetAt }
 ${lifecycleFields}
 }`;
}
export function itemQuery(stream: "issues" | "prs") {
	const field = stream === "prs" ? "pullRequests" : "issues";
	return `query RefreshItems($id:ID!,$after:String!) { node(id:$id) { ... on Repository { ${field}(states:OPEN,first:100,after:$after,orderBy:{field:UPDATED_AT,direction:DESC}) { ${page} nodes { ${stream === "prs" ? prFields : issueFields} } } } } }`;
}
