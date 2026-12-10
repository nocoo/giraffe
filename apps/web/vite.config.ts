import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { localEnvironmentPlugin } from "../../scripts/local-environment-plugin.ts";

const devProxyOnly = process.env.GIRAFFE_DEV_PROXY === "1";
const workerOnly = process.env.GIRAFFE_WORKER_ONLY === "1";
const persistPath = process.env.GIRAFFE_PERSIST;
const TEST_MODES = new Set(["test-a", "test-b", "bdd"]);

export default defineConfig(({ mode }) => ({
	envDir: TEST_MODES.has(mode) ? ".cloudflare/empty-env" : "../..",
	plugins: [
		react(),
		tailwindcss(),
		...(workerOnly ? [] : [localEnvironmentPlugin()]),
		...(devProxyOnly
			? []
			: [
					cloudflare({
						types: { includeRuntime: false },
						...(persistPath ? { persistState: { path: persistPath } } : {}),
					}),
				]),
	],
	server: {
		cors: false,
		host: "127.0.0.1",
		port: 7045,
		strictPort: true,
		allowedHosts: ["giraffe.dev.hexly.ai"],
		hmr: {
			host: "giraffe.dev.hexly.ai",
			protocol: "wss",
			clientPort: 443,
		},
	},
}));
