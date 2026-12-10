import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ensureDevVars } from "./ensure-dev-vars";
import { ensureLocalSchema } from "./local-d1";
import { seedLocalDemoIfEmpty } from "./seed-local";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const webDir = join(root, "apps/web");
const cfBin = join(root, "node_modules/.bin/cf");
const viteBin = join(root, "node_modules/.bin/vite");
const serverOnly = process.argv.includes("--server-only");

ensureDevVars(root);
ensureLocalSchema();
seedLocalDemoIfEmpty();

const spawn = (cmd: string[], env: Record<string, string> = {}) =>
	Bun.spawn(cmd, {
		cwd: webDir,
		env: { ...process.env, ...env },
		stdin: "inherit",
		stdout: "inherit",
		stderr: "inherit",
	});

const worker = spawn(
	[
		cfBin,
		"dev",
		"--",
		"--host",
		"127.0.0.1",
		"--port",
		serverOnly ? "7045" : "37045",
		"--strictPort",
	],
	{ GIRAFFE_WORKER_ONLY: "1" },
);
const children = serverOnly
	? [worker]
	: [worker, spawn([viteBin, "--port", "7045", "--strictPort"], { GIRAFFE_DEV_PROXY: "1" })];

const stop = () => {
	for (const child of children) child.kill();
};
for (const [signal, code] of [
	["SIGINT", 130],
	["SIGTERM", 143],
] as const) {
	process.on(signal, () => {
		stop();
		process.exit(code);
	});
}

const code = await Promise.race(children.map((child) => child.exited));
stop();
process.exit(code ?? 1);
