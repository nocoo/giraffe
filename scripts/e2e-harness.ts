import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { closeSync, fsyncSync, openSync, writeSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { GIRAFFE_D1_ID } from "./local-d1";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const WEB_DIR = join(ROOT, "apps/web");
export const CF_BIN = join(ROOT, "node_modules/.bin/cf");
export const CF_CONFIG = join(WEB_DIR, "cloudflare.config.ts");
export const ZERO_KEY = "0".repeat(64);
const SCHEMA = join(ROOT, "apps/web/src/server/lib/db/schema.sql");

export type HttpHandle = { close: () => Promise<void> };

export function listen(
	port: number,
	handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<HttpHandle> {
	return new Promise((resolve, reject) => {
		const server = createServer(handler);
		server.on("error", reject);
		server.listen(port, "127.0.0.1", () =>
			resolve({ close: () => new Promise((done) => server.close(() => done())) }),
		);
	});
}

function occupyingPid(port: number): string {
	try {
		return execFileSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], {
			encoding: "utf8",
		})
			.trim()
			.split("\n")
			.filter(Boolean)
			.join(",");
	} catch {
		return "unknown";
	}
}

export async function assertPortFree(port: number): Promise<void> {
	await new Promise<void>((resolve, reject) => {
		const server = createServer();
		server.once("error", (err) => {
			const code =
				err && typeof err === "object" && "code" in err
					? String((err as { code: unknown }).code)
					: "";
			reject(
				code === "EADDRINUSE"
					? new Error(`port ${port} already in use (pid ${occupyingPid(port)})`)
					: err,
			);
		});
		server.listen(port, "127.0.0.1", () => server.close(() => resolve()));
	});
}

export function readBody(req: IncomingMessage): Promise<string> {
	return new Promise((resolve) => {
		const chunks: Buffer[] = [];
		req.on("data", (chunk) => chunks.push(chunk as Buffer));
		req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
	});
}

export function sendJson(
	res: ServerResponse,
	status: number,
	body: unknown,
	headers: Record<string, string> = {},
): void {
	res.statusCode = status;
	res.setHeader("content-type", "application/json");
	for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
	res.end(JSON.stringify(body));
}

export function createRunner() {
	const children: ChildProcess[] = [];
	const servers: HttpHandle[] = [];

	const track = (child: ChildProcess) => {
		children.push(child);
		child.on("exit", () => {
			const idx = children.indexOf(child);
			if (idx >= 0) children.splice(idx, 1);
		});
	};

	const run = (
		cmd: string,
		args: string[],
		extra: Record<string, string> = {},
		cwd: string = ROOT,
	) =>
		new Promise<void>((resolve, reject) => {
			const child = spawn(cmd, args, {
				cwd,
				env: { ...process.env, ...extra },
				stdio: "inherit",
			});
			track(child);
			child.on("exit", (code) =>
				code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}`)),
			);
		});

	async function stopWorker(worker: ChildProcess): Promise<void> {
		if (worker.exitCode !== null) return;
		worker.kill("SIGTERM");
		await Promise.race([
			new Promise<void>((resolve) => worker.once("exit", () => resolve())),
			Bun.sleep(1_000),
		]);
		if (worker.exitCode === null) {
			worker.kill("SIGKILL");
			await new Promise<void>((resolve) => worker.once("exit", () => resolve()));
		}
	}

	async function waitLive(port: number, timeoutMs = 60_000): Promise<void> {
		const start = Date.now();
		while (Date.now() - start < timeoutMs) {
			try {
				const res = await fetch(`http://127.0.0.1:${port}/api/live`);
				if (res.ok && ((await res.json()) as { d1_marker?: string }).d1_marker === "test") return;
			} catch {
				// retry until live
			}
			await Bun.sleep(200);
		}
		throw new Error("live poll timeout");
	}

	async function applySchema(persist: string): Promise<void> {
		await rm(persist, { recursive: true, force: true });
		await mkdir(persist, { recursive: true });
		const schemaSql = await readFile(SCHEMA, "utf8");
		const markerSql =
			"CREATE TABLE IF NOT EXISTS _test_marker (key TEXT PRIMARY KEY, value TEXT NOT NULL);\nINSERT OR REPLACE INTO _test_marker (key, value) VALUES ('env', 'test');\n";
		const d1 = (sql: string) =>
			run(
				CF_BIN,
				["d1", "raw", GIRAFFE_D1_ID, "--local", "--persist-to", persist, "--sql", sql],
				{},
				WEB_DIR,
			);
		await d1(schemaSql);
		await d1(markerSql);
	}

	async function withWorker(
		opts: {
			port: number;
			persist: string;
			mode: "test-a" | "test-b" | "bdd";
			logPath: string;
		},
		fn: () => Promise<void>,
	): Promise<void> {
		await applySchema(opts.persist);
		await assertPortFree(opts.port);
		await writeFile(opts.logPath, "");
		const logFd = openSync(opts.logPath, "a");
		const worker = spawn(
			CF_BIN,
			[
				"dev",
				"--mode",
				opts.mode,
				"--",
				"--host",
				"127.0.0.1",
				"--port",
				String(opts.port),
				"--strictPort",
			],
			{
				cwd: WEB_DIR,
				env: {
					...process.env,
					GIRAFFE_WORKER_ONLY: "1",
					GIRAFFE_PERSIST: opts.persist,
				},
				stdio: ["ignore", "pipe", "pipe"],
			},
		);
		track(worker);
		const pipe = (stream: NodeJS.WriteStream) => (chunk: Buffer) => {
			writeSync(logFd, Uint8Array.from(chunk));
			stream.write(chunk);
		};
		worker.stdout?.on("data", pipe(process.stdout));
		worker.stderr?.on("data", pipe(process.stderr));
		try {
			await waitLive(opts.port);
			await fn();
		} finally {
			await stopWorker(worker);
			fsyncSync(logFd);
			closeSync(logFd);
		}
	}

	async function shutdown(): Promise<void> {
		for (const child of [...children]) if (child.exitCode === null) child.kill("SIGTERM");
		await Bun.sleep(300);
		for (const child of [...children]) if (child.exitCode === null) child.kill("SIGKILL");
		for (const server of servers) await server.close();
	}

	const registerSignals = () => {
		for (const sig of ["SIGINT", "SIGTERM"] as const) {
			process.once(sig, () => {
				void shutdown().finally(() => process.exit(1));
			});
		}
	};

	const listenTracked = async (
		port: number,
		handler: (req: IncomingMessage, res: ServerResponse) => void,
	) => {
		await assertPortFree(port);
		const handle = await listen(port, handler);
		servers.push(handle);
		return handle;
	};

	return { run, withWorker, shutdown, registerSignals, listenTracked };
}
