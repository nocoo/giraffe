import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { closeSync, fsyncSync, openSync, writeSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const WRANGLER_BIN = join(ROOT, "node_modules/.bin/wrangler");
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

	const run = (cmd: string, args: string[], extra: Record<string, string> = {}) =>
		new Promise<void>((resolve, reject) => {
			const child = spawn(cmd, args, {
				cwd: ROOT,
				env: { ...process.env, ...extra },
				stdio: "inherit",
			});
			track(child);
			child.on("exit", (code) =>
				code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}`)),
			);
		});

	async function stopWrangler(wrangler: ChildProcess): Promise<void> {
		if (wrangler.exitCode !== null) return;
		wrangler.kill("SIGTERM");
		await Promise.race([
			new Promise<void>((resolve) => wrangler.once("exit", () => resolve())),
			Bun.sleep(1_000),
		]);
		if (wrangler.exitCode === null) {
			wrangler.kill("SIGKILL");
			await new Promise<void>((resolve) => wrangler.once("exit", () => resolve()));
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

	async function writeWranglerConfig(
		tmp: string,
		port: number,
		assetsDir: string,
	): Promise<string> {
		const configPath = join(tmp, "wrangler.toml");
		const rootToml = await readFile(join(ROOT, "wrangler.toml"), "utf8");
		await writeFile(
			configPath,
			rootToml
				.replaceAll("port = 7045", `port = ${port}`)
				.replaceAll('directory = "./dist/client"', `directory = ${JSON.stringify(assetsDir)}`)
				.replaceAll(
					'main = "apps/web/src/server/index.ts"',
					`main = ${JSON.stringify(join(ROOT, "apps/web/src/server/index.ts"))}`,
				),
		);
		return configPath;
	}

	async function applySchema(persist: string, tmp: string, config: string): Promise<void> {
		await rm(persist, { recursive: true, force: true });
		await mkdir(persist, { recursive: true });
		const d1 = (file: string) =>
			run(WRANGLER_BIN, [
				"d1",
				"execute",
				"giraffe-db",
				"--local",
				`--persist-to=${persist}`,
				`--config=${config}`,
				`--file=${file}`,
			]);
		await d1(SCHEMA);
		const marker = join(tmp, "marker.sql");
		await writeFile(
			marker,
			"CREATE TABLE IF NOT EXISTS _test_marker (key TEXT PRIMARY KEY, value TEXT NOT NULL);\nINSERT OR REPLACE INTO _test_marker (key, value) VALUES ('env', 'test');\n",
		);
		await d1(marker);
	}

	async function withWorker(
		opts: {
			port: number;
			persist: string;
			tmp: string;
			config: string;
			envFile: string;
			logPath: string;
		},
		fn: () => Promise<void>,
	): Promise<void> {
		await applySchema(opts.persist, opts.tmp, opts.config);
		await assertPortFree(opts.port);
		await writeFile(opts.logPath, "");
		const logFd = openSync(opts.logPath, "a");
		const wrangler = spawn(
			WRANGLER_BIN,
			[
				"dev",
				"--local",
				"--port",
				String(opts.port),
				`--persist-to=${opts.persist}`,
				`--config=${opts.config}`,
				`--env-file=${opts.envFile}`,
			],
			{ cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] },
		);
		track(wrangler);
		const pipe = (stream: NodeJS.WriteStream) => (chunk: Buffer) => {
			writeSync(logFd, Uint8Array.from(chunk));
			stream.write(chunk);
		};
		wrangler.stdout?.on("data", pipe(process.stdout));
		wrangler.stderr?.on("data", pipe(process.stderr));
		try {
			await waitLive(opts.port);
			await fn();
		} finally {
			await stopWrangler(wrangler);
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

	return { run, writeWranglerConfig, withWorker, shutdown, registerSignals, listenTracked };
}
