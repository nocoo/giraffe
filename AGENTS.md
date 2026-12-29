# Giraffe

Personal GitHub console on Cloudflare Workers (Hono + D1 `giraffe-db` + DO `RefreshRunner`) with Vite React/Basalt SPA in a Bun monorepo (`apps/web`).
Docs: [README](README.md) · [Docs Index](docs/README.md) · [Unified Refresh](docs/15-unified-refresh.md) · [Machine API](docs/11-agent-api.md) · [Release Ops](docs/16-release-operations.md) · [Retrospective](Retrospective.md)

## Commands & Pitfalls

- Daily dev: `bun run dev` (`https://giraffe.dev.hexly.ai`, Vite `7045` + `cf dev` Worker `37045`; `dev:server` runs API-only on `7045`).
- Cloudflare CLI (`cf@1.0.0`, config `apps/web/cloudflare.config.ts`): `bun run cf:typegen` (`cf workers types --include-runtime=false` → `apps/web/.cloudflare/types/index.d.ts`), `bun run build` (`cf build` → `apps/web/.cloudflare/output`), `bun run deploy:check` (`cf deploy --prebuilt --dry-run`), D1 UUID `02138e3b-9b18-48b3-95b3-fa8bccd8faa8` (`cf d1 migrations apply 02138e3b-9b18-48b3-95b3-fa8bccd8faa8`).
- `.dev.vars` seeds from `dev.vars.example`; replace `TOKEN_ENCRYPTION_KEY_V1` before storing real PATs and keep `TOKEN_ENCRYPTION_KEY_CURRENT=1`.
- L4 (`bun run test:e2e:bdd`) needs Chromium (`bunx playwright install chromium`); `bun run gate:security` fails if `gitleaks` or `osv-scanner` is missing.
- Keep fixed test ports free across concurrent worktrees; conflicts fail instead of falling back to dev.

## Invariants

- **PAT secrecy**: Plaintext GitHub PAT exists only in submit body, Worker memory, and `Authorization`; never persist, log, trace, or return it.
- **Encryption & errors**: D1 stores PATs as AES-GCM envelopes; error records store safe codes, never raw upstream failures.
- **Access & tenancy**: `workers_dev = false`, `preview_urls = false`; Access JWT (`iss`/`aud`/JWKS), no in-app login; deployment-shared accounts.
- **Fetch & layers**: Browser uses `apps/web/src/client/lib/api.ts` (`/api/`); GitHub uses `createGithubClient(env)`; server tests never import `client/`.
- **Read-only GET**: Snapshot/observation GETs never fetch upstream, write, or log token activity; prod ignores fixture GitHub/JWKS overrides.
- **Test isolation**: Tests use local `cf dev`/Miniflare SQLite + stubs — never real PATs, daily `.dev.vars`, `api.github.com`, remote D1, or remote `-test`.
- **Unified refresh**: Single `RefreshRunner` (A then serial B), 03:00 Shanghai starred cron (`0 19 * * *`); new repos get initial observations, no auto-star.
- **Observation cache**: Only new refresh tables feed observations; legacy modes/queues and `/analysis` stay removed ([spec](docs/15-unified-refresh.md)).
- **Backfill & blackout**: `lookbackDays` covers closed Shanghai days for starred repos only; operational blackout 00:50 Shanghai until daily refresh ends.
- **Machine API**: `/api/v1/*` enforces hash-only, fixed-account, scoped <=90d bearer tokens (raw once at mint); Access bypass is `/api/v1/*` only.
- **Machine writes**: Token UI writes need same-origin; agent records/reports/jobs are revisioned, observations read-only ([spec](docs/11-agent-api.md)).
- **Release & migrations**: `main` push CD owns prod deploy (`giraffe-db` + Worker + `/api/live`); no laptop deploy ([ops](docs/16-release-operations.md)). For `/api/live` and monitoring setup, use `system1-live`.
- **Additive D1 migrations**: Apply additive migrations before dependent code; verify factory migrations on backup copy (`scripts/verify-factory-migration.ts`).

## Quality Exceptions

Follows `system1-quality` ([quality-slots.yml](.github/workflows/quality-slots.yml); `quality / Z1: Gate` required on `main`; hooks in `.githooks/` via `core.hooksPath`).

- `L1 Unit`: `bun test` + `lcov_gate.ts` (`>=90%` lines/funcs, `0` unimported files on `apps/web/src/**/*.{ts,tsx}`, excluding shells in `bunfig.toml` & `quality-slots.yml`). Bun LCOV emits no `BRF`/`BRH` branch records and ignores `/* v8 ignore */`. `L2 Runtime`: `N/A` (in `L3`).
- `S2 Lint/Fmt` gaps: `bun lint`/`bun fmt` lack `css/*`, `html/*`, and `performance/noDelete` rules; `security/noSecrets` is covered by G1 `gitleaks`; raw `fetch` prohibition is enforced by `scripts/gate-invariants.ts` (run locally in `bun run lint` and in CI `S1: Types` so `S2: Lint` skips `node_modules`).
- `P1 Package`: `bun run deploy:check` (`cf deploy --prebuilt --dry-run`) reusing `B1` (`apps/web/.cloudflare/output`); `manual`: backup D1 migration check; `planned`: per-run temp dirs, full factory L3 inventory.

## Skills

- `giraffe-api` ([SKILL.md](skills/giraffe-api/SKILL.md)): shipped `/api/v1/*` bot skill; keep synced with machine API changes.

## Resources & Isolation

| Lane      | Endpoints / State                                                   | Boundary                                                |
| --------- | ------------------------------------------------------------------- | ------------------------------------------------------- |
| Daily dev | `7045`/`37045` (`dev:server`: `7045`); `apps/web/.cloudflare/state` | `giraffe.dev.hexly.ai`; local D1, real GitHub default   |
| L3 API    | `17045`, GitHub `17046`, JWKS `17047`; `.cloudflare/e2e`            | Separate Workers for A + signed-JWT B; runner env only  |
| L4 E2E    | `27045`, GitHub `27046`; `.cloudflare/e2e-pw`                       | Built output (`apps/web/.cloudflare/output`) + fixtures |
| Prod      | `giraffe.hexly.ai`, Worker `giraffe`, D1 `giraffe-db`               | `production`; read-only unless authorized; `/api/live`  |

- Target runner: verify `_test_marker(env=test)` before reset/cleanup; reject remote bindings or credential fallback.
