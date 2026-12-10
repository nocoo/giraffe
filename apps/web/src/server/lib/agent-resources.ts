import { z } from "zod";
import {
	type AgentResource,
	createResourceSchema,
	listResourceSchema,
	type ResourceCollection,
	updateResourceSchema,
} from "../../lib/agent-resource";
import {
	decodeGithubDaily,
	decodeGithubDailyResource,
	type GithubDaily,
} from "../../lib/github-daily";
import type { Db } from "./db/d1";
import { ApiError } from "./errors";
import { createId } from "./id";

type Row = Omit<AgentResource, "payload"> & { payload: string };
const COLUMNS =
	"id,account_id,repository,type,status,source_version,payload,revision,created_at,updated_at";
const DAILY_DATE = "json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.date')";
const decode = (row: Row): AgentResource => ({
	...row,
	payload: JSON.parse(row.payload) as AgentResource["payload"],
});
const invalid = () => new ApiError(400, "validation_failed", "invalid resource");
const invalidDaily = () =>
	new ApiError(
		400,
		"validation_failed",
		"Invalid daily report; use canonical POST after deleting an invalid legacy report",
	);

const dailyPayloadSchema = z.custom<GithubDaily>((value) => decodeGithubDaily(value) !== null);
const dailyCreateSchema = createResourceSchema.extend({
	type: z.literal("github-daily"),
	repository: z.null().default(null),
	status: z.literal("completed"),
	payload: dailyPayloadSchema,
});
const reportPatchEnvelopeSchema = updateResourceSchema
	.omit({ payload: true })
	.extend({ payload: z.unknown().optional() });
const dailyPatchSchema = updateResourceSchema
	.extend({
		type: z.literal("github-daily").optional(),
		repository: z.null().optional(),
		status: z.literal("completed").optional(),
		payload: dailyPayloadSchema.optional(),
		revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
	})
	.refine((value) => Object.values(value).every((field) => field !== undefined));

async function resourceRow(db: Db, account: string, collection: ResourceCollection, id: string) {
	return db
		.prepare(`SELECT ${COLUMNS} FROM agent_resources WHERE account_id=? AND collection=? AND id=?`)
		.bind(account, collection, id)
		.first<Row>();
}

export async function getResource(
	db: Db,
	account: string,
	collection: ResourceCollection,
	id: string,
) {
	const row = await resourceRow(db, account, collection, id);
	return row ? decode(row) : null;
}

export async function listResources(
	db: Db,
	account: string,
	collection: ResourceCollection,
	input: unknown,
) {
	const parsed = listResourceSchema.safeParse(input);
	if (!parsed.success) throw invalid();
	const q = parsed.data;
	const clauses = ["account_id=?", "collection=?", "id>?"];
	const args: (string | number | null)[] = [account, collection, q.cursor ?? ""];
	for (const key of ["type", "status", "repository"] as const)
		if (q[key] !== undefined) {
			clauses.push(`${key} IS ?`);
			args.push(q[key]);
		}
	const result = await db
		.prepare(
			`SELECT ${COLUMNS} FROM agent_resources WHERE ${clauses.join(" AND ")} ORDER BY id LIMIT ?`,
		)
		.bind(...args, q.limit + 1)
		.all<Row>();
	const items = result.results.slice(0, q.limit).map(decode);
	return {
		account_id: account,
		items,
		nextCursor: result.results.length > q.limit ? (items.at(-1)?.id ?? null) : null,
	};
}

async function createDailyReport(db: Db, account: string, input: unknown): Promise<AgentResource> {
	const parsed = dailyCreateSchema.safeParse(input);
	if (!parsed.success) throw invalidDaily();
	const value = parsed.data;
	const id = `github-daily-${value.payload.date}`;
	if (value.id !== undefined && value.id !== id) throw invalidDaily();
	const now = new Date().toISOString();
	const row = await db
		.prepare(
			`INSERT INTO agent_resources(account_id,collection,id,repository,type,status,source_version,payload,created_at,updated_at) VALUES(?,'reports',?,NULL,'github-daily','completed',?,?,?,?) ON CONFLICT(account_id,collection,id) DO UPDATE SET status=excluded.status,source_version=excluded.source_version,payload=excluded.payload,revision=agent_resources.revision+1,updated_at=excluded.updated_at WHERE agent_resources.type='github-daily' AND agent_resources.repository IS NULL AND ${DAILY_DATE}=json_extract(excluded.payload,'$.date') AND typeof(agent_resources.revision)='integer' AND agent_resources.revision>=1 AND agent_resources.revision<9007199254740991 RETURNING ${COLUMNS}`,
		)
		.bind(account, id, value.source_version, JSON.stringify(value.payload), now, now)
		.first<Row>();
	if (!row)
		throw new ApiError(409, "resource_exists", "Daily report ID collides with another resource");
	return decode(row);
}

async function updateDailyReport(
	db: Db,
	account: string,
	previous: Row,
	input: unknown,
): Promise<AgentResource> {
	const parsed = dailyPatchSchema.safeParse(input);
	const current = decodeGithubDailyResource(previous);
	if (
		!parsed.success ||
		!current ||
		(parsed.data.payload && parsed.data.payload.date !== current.payload.date)
	)
		throw invalidDaily();
	const item = { ...current, ...parsed.data, updated_at: new Date().toISOString() };
	const row = await db
		.prepare(
			`UPDATE agent_resources SET status=?,source_version=?,payload=?,revision=revision+1,updated_at=? WHERE account_id=? AND collection='reports' AND id=? AND revision=? AND revision<9007199254740991 AND type='github-daily' AND repository IS NULL AND ${DAILY_DATE}=? RETURNING ${COLUMNS}`,
		)
		.bind(
			item.status,
			item.source_version,
			JSON.stringify(item.payload),
			item.updated_at,
			account,
			current.id,
			parsed.data.revision,
			current.payload.date,
		)
		.first<Row>();
	if (!row) throw new ApiError(409, "revision_conflict", "Daily report changed");
	return decode(row);
}

export async function createResource(
	db: Db,
	account: string,
	collection: ResourceCollection,
	input: unknown,
) {
	if (
		collection === "reports" &&
		input &&
		typeof input === "object" &&
		"type" in input &&
		input.type === "github-daily"
	)
		return createDailyReport(db, account, input);
	const parsed = createResourceSchema.safeParse(input);
	if (!parsed.success) throw invalid();
	const value = parsed.data;
	const id = value.id ?? createId();
	const now = new Date().toISOString();
	const result = await db
		.prepare(
			"INSERT INTO agent_resources(account_id,collection,id,repository,type,status,source_version,payload,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(account_id,collection,id) DO NOTHING",
		)
		.bind(
			account,
			collection,
			id,
			value.repository,
			value.type,
			value.status,
			value.source_version,
			JSON.stringify(value.payload),
			now,
			now,
		)
		.run();
	if (!result.meta.changes) throw new ApiError(409, "resource_exists", "resource already exists");
	return { ...value, id, account_id: account, revision: 1, created_at: now, updated_at: now };
}

export async function updateResource(
	db: Db,
	account: string,
	collection: ResourceCollection,
	id: string,
	input: unknown,
) {
	const parsedEnvelope =
		collection === "reports"
			? reportPatchEnvelopeSchema.safeParse(input)
			: updateResourceSchema.safeParse(input);
	if (!parsedEnvelope.success) throw invalid();
	const row = await resourceRow(db, account, collection, id);
	if (collection === "reports" && row?.type === "github-daily")
		return updateDailyReport(db, account, row, input);
	const parsed = collection === "reports" ? updateResourceSchema.safeParse(input) : parsedEnvelope;
	if (!parsed.success) throw invalid();
	if (!row) throw new ApiError(404, "not_found", "resource not found");
	if (collection === "reports" && parsed.data.type === "github-daily") throw invalid();
	const previous = decode(row);
	const item = {
		...previous,
		...parsed.data,
		revision: parsed.data.revision + 1,
		updated_at: new Date().toISOString(),
	};
	const result = await db
		.prepare(
			"UPDATE agent_resources SET repository=?,type=?,status=?,source_version=?,payload=?,revision=revision+1,updated_at=? WHERE account_id=? AND collection=? AND id=? AND revision=? AND (collection!='reports' OR type!='github-daily')",
		)
		.bind(
			item.repository,
			item.type,
			item.status,
			item.source_version,
			JSON.stringify(item.payload),
			item.updated_at,
			account,
			collection,
			id,
			parsed.data.revision,
		)
		.run();
	if (!result.meta.changes) throw new ApiError(409, "revision_conflict", "resource changed");
	return item;
}

export async function deleteResource(
	db: Db,
	account: string,
	collection: ResourceCollection,
	id: string,
	revision: number,
) {
	if (!Number.isSafeInteger(revision) || revision < 1) throw invalid();
	const result = await db
		.prepare(
			"DELETE FROM agent_resources WHERE account_id=? AND collection=? AND id=? AND revision=?",
		)
		.bind(account, collection, id, revision)
		.run();
	if (!result.meta.changes)
		throw new ApiError(
			(await getResource(db, account, collection, id)) ? 409 : 404,
			"revision_conflict",
			"resource missing or changed",
		);
}
