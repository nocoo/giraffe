import { bindings, defineConfig, defineWorker, exports, triggers } from "cf/config";

const ZERO_KEY = "0".repeat(64);

function testEnv(mode: string | undefined) {
	if (mode === "test-a") {
		return {
			ENVIRONMENT: bindings.text("development"),
			TOKEN_ENCRYPTION_KEY_CURRENT: bindings.text("1"),
			TOKEN_ENCRYPTION_KEY_V1: bindings.text(ZERO_KEY),
			GITHUB_API_BASE: bindings.text("http://127.0.0.1:17046"),
			HEXLY_API_BASE: bindings.text("http://127.0.0.1:17046/hexly"),
		};
	}
	if (mode === "test-b") {
		return {
			ENVIRONMENT: bindings.text("test"),
			TOKEN_ENCRYPTION_KEY_CURRENT: bindings.text("1"),
			TOKEN_ENCRYPTION_KEY_V1: bindings.text(ZERO_KEY),
			GITHUB_API_BASE: bindings.text("http://127.0.0.1:17046"),
			HEXLY_API_BASE: bindings.text("http://127.0.0.1:17046/hexly"),
			CF_ACCESS_TEAM_DOMAIN: bindings.text("http://127.0.0.1:17047"),
			CF_ACCESS_AUD: bindings.text("giraffe-e2e"),
			ACCESS_JWKS_URL: bindings.text("http://127.0.0.1:17047/cdn-cgi/access/certs"),
		};
	}
	if (mode === "bdd") {
		return {
			ENVIRONMENT: bindings.text("development"),
			TOKEN_ENCRYPTION_KEY_CURRENT: bindings.text("1"),
			TOKEN_ENCRYPTION_KEY_V1: bindings.text(ZERO_KEY),
			GITHUB_API_BASE: bindings.text("http://127.0.0.1:27046"),
			HEXLY_API_BASE: bindings.text("http://127.0.0.1:27046/hexly"),
		};
	}
	return {};
}

export default defineConfig((ctx) => {
	const worker = defineWorker({
		name: "giraffe",
		entrypoint: "./src/server/index.ts",
		compatibilityDate: "2026-04-01",
		workersDev: false,
		previewUrls: false,
		placement: { mode: "smart" },
		observability: { enabled: true },
		assets: {
			runWorkerFirst: ["/api", "/api/*"],
			notFoundHandling: "single-page-application",
		},
		domains: ["giraffe.hexly.ai"],
		triggers: [triggers.scheduled({ schedule: "0 19 * * *" })],
		exports: {
			RefreshRunner: exports.durableObject({ storage: "sqlite" }),
		},
		env: {
			ASSETS: bindings.assets(),
			DB: bindings.d1({
				name: "giraffe-db",
				id: "02138e3b-9b18-48b3-95b3-fa8bccd8faa8",
			}),
			REFRESH_RUNNER: bindings.durableObject({
				worker: "giraffe",
				exportName: "RefreshRunner",
			}),
			...testEnv(ctx.mode),
		},
	});

	return {
		worker,
	};
});
