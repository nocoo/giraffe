import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ensureDevVars } from "./ensure-dev-vars";
import { ensureLocalSchema } from "./local-d1";
import { seedLocalDemoIfEmpty } from "./seed-local";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const wranglerBin = join(root, "node_modules/.bin/wrangler");
const viteBin = join(root, "node_modules/.bin/vite");
const serverOnly = process.argv.includes("--server-only");

if (serverOnly) {
	await mkdir(join(root, "dist/client"), { recursive: true });
	await writeFile(join(root, "dist/client/index.html"), "<!doctype html><title>giraffe</title>\n");
}
ensureDevVars(root);
ensureLocalSchema();
seedLocalDemoIfEmpty();

const spawn = (cmd: string[]) =>
	Bun.spawn(cmd, { cwd: root, stdin: "inherit", stdout: "inherit", stderr: "inherit" });

const wrangler = spawn([
	wranglerBin,
	"dev",
	"--local",
	"--ip",
	"127.0.0.1",
	"--port",
	serverOnly ? "7045" : "37045",
]);
const children = serverOnly
	? [wrangler]
	: [wrangler, spawn([viteBin, "--port", "7045", "--strictPort"])];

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
