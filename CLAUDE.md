# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

CalSync — an appointment scheduling / public booking app ("Quiet Operations" design language: cream workspace, forest/coral/sand accents). Full-stack TypeScript monorepo: React client + Express/tRPC server + MySQL, plus an Electron desktop shell that wraps the deployed web app.

Package manager is **pnpm** (`packageManager: pnpm@10.4.1`; wouter is patched via `patches/`).

## Commands

```bash
pnpm dev          # full dev server (tsx server/_core/index.ts; serves Vite middleware)
pnpm dev:web      # Vite only on :3000, proxies /api → localhost:3000 (run pnpm dev alongside)
pnpm check        # tsc --noEmit
pnpm test         # vitest run (server tests only)
pnpm build        # vite build → dist/public + esbuild server → dist/index.js
pnpm start        # production: node dist/index.js
pnpm verify       # check + test + build (pre-release gate)
pnpm db:push      # drizzle-kit generate && migrate (requires DATABASE_URL)
pnpm format       # prettier
```

Single test: `pnpm vitest run server/calendarSync.test.ts`; filter by name with `-t "pattern"`. Vitest only includes `server/**/*.test.ts` / `*.spec.ts` — there are no client tests.

CI (`.github/workflows/ci.yml`, Node 20 + pnpm 10.4.1) runs exactly `pnpm check`, `pnpm test`, `pnpm build` on push/PR to `main` — the same gate as `pnpm verify`, so run it locally before pushing.

Staging/ops (bash, Windows users run via Git Bash):

```bash
docker compose -f docker-compose.staging.yml up -d   # MySQL 8.4 on 127.0.0.1:3307
pnpm build && docker build -t calsync-staging -f Dockerfile.staging .  # runtime-only app image
./staging-smoke.sh                                    # curls /, /health, /ready
./mysql-backup.sh                                     # mysqldump to ./backups (needs DATABASE_URL)
```

## Environment

Copy `.env.example`. In **production**, `validateEnvironment()` (`server/_core/env.ts`) hard-fails without `JWT_SECRET`, `DATABASE_URL`, and `CALENDAR_TOKEN_ENCRYPTION_KEY` (first two/secrets must be ≥32 chars). Integration features gate on env pairs reported by `integrationStatus()` (google, microsoft, email, sms, ai) and surface through `GET /ready`. In production the server also refuses to boot when the database fails a live `SELECT 1` probe. AI calls use the unified `AI_BASE_URL`/`AI_API_KEY` config (legacy `BUILT_IN_FORGE_*` remain as fallbacks), tuned by `LLM_REQUEST_TIMEOUT_MS` (default 30000) and `LLM_MAX_RETRIES` (default 2). The server binds `HOST` (default **127.0.0.1**; containers set `0.0.0.0`) and scans up to 20 ports from `PORT` (default 3000).

## Architecture

### Request flow

Express (`server/_core/index.ts`) mounts, in order: request logging (skips `/health`), security headers (CSP, HSTS, CSRF origin check on mutating verbs — a missing `Origin` is rejected unless the caller carries a Bearer token), body parsers, the single `/health` + `/ready` probe pair, tRPC path-scoped rate limiting, the auth-gated storage proxy (only `brand/` and `public/` keys are public), OAuth routes, calendar-connection routes, then tRPC at `/api/trpc`. In dev it attaches the Vite dev server; in production it serves `dist/public` with an SPA fallback. Unhandled errors return a generic 500 and are logged, never leaked to the client.

- `server/_core/` is platform plumbing from the Manus template: `env.ts`, `oauth.ts` (HMAC-SHA256 session tokens in the `app_session_id` cookie; login redirects to `OAUTH_SERVER_URL`), `context.ts` (resolves `ctx.user` from cookie or `Authorization: Bearer`), `llm.ts` (OpenAI-compatible `invokeLLM` with per-attempt timeouts, jittered backoff on network/429/5xx, and metadata-only logging), `logger.ts` (structured logger, `LOG_LEVEL`/`LOG_DIR`), `rateLimiter.ts` (fixed-window in-memory limiter mounted per tRPC path), `trpc.ts`, `cookies.ts`, `vite.ts`.
- `server/routers.ts` is the entire tRPC surface: `auth`, `schedule` (appointments + recurring series with instance/series-scoped edits), `notifications`, `push`, `bookingPage`, `publicBooking` (anonymous self-serve booking by slug; manage/reschedule/cancel via one-time tokens — stored SHA-256-hashed, 90-day TTL links), `notificationSettings` (email/SMS templates; placeholders restricted to `clientName|appointmentType|appointmentTime|manageUrl`, `{{manageUrl}}` mandatory), `calendarConnections`, `aiScheduling`.
- `server/db.ts` (~900 lines) is the single data-access module for everything except calendar sync. `getDb()` returns `null` when `DATABASE_URL` is unset and callers degrade to no-ops — do not assume a DB connection exists. Booking mutations fan out to `confirmationDelivery.ts` (email/SMS) and `pushNotifications.ts` (web-push). `server/backgroundJobs.ts` starts the durable calendar-sync worker and reminder scheduler at boot (only when a database is configured) and stops them gracefully on SIGINT/SIGTERM.

### Calendar sync pipeline

Layered and interface-driven; the pieces are tested in isolation:

- `calendarSync.ts` — provider capability contracts (google/outlook = OAuth, icloud = CalDAV), HMAC-signed expiring OAuth callback state (`createCalendarCallbackState`/`verifyCalendarCallbackState`), and the `CalendarSyncAdapter` interface. Adapters must return only normalized event deltas and never expose tokens to the browser.
- `calendarProviders.ts` / `caldavProvider.ts` — live provider adapters; `calendarCredentials.ts` — AES encryption of stored provider tokens (`CALENDAR_TOKEN_ENCRYPTION_KEY`) and the provider-activation gate that returns 503 until credentials are configured.
- `calendarSyncService.ts` — `synchronizeCalendar(adapter, store, calendarId)`: checkpoint-based incremental sync (cursor + dedupe by externalId + cancelled→delete) against the `SyncStore` interface, implemented for MySQL in `drizzleSyncStore.ts`.
- `durableJobQueue.ts` + `durableWorker.ts` — MySQL-backed job queue (`syncJobs` table) with row-level claim leases, exponential-backoff retries, and expired-lease recovery; `syncJobHandler.ts` wires adapter+store into a job.

### AI features — review-first pattern

`aiScheduling.ts` and `aiEventComposer.ts` use structured-output LLM calls validated by zod schemas to produce *proposals* (appointment types, availability windows, events). Nothing is written until a separate protected mutation (`aiScheduling.applyProposal` / `applyEventProposal`) re-validates the reviewed proposal; `needsClarification` blocks application. Preserve this two-step shape when extending AI features.

### Client

React 19 + Tailwind 4 + shadcn/Radix (`components.json`), routing via **wouter** in `client/src/App.tsx`: `/` (Home), `/book/:slug` (public booking), `/manage/:token`, `/settings/notifications`. Home.tsx is the real authenticated scheduling workspace despite its name; `pages/Workspace.tsx` is a vestigial template component imported in App.tsx but never routed — don't build on it. tRPC client is `client/src/lib/trpc.ts` (TanStack Query integration). `client/public/push-sw.js` is registered at app mount for web push. Design tokens/theme are light-first ("Quiet Operations") — match existing palette conventions.

### Shared

`shared/` is imported by both sides via the `@shared` alias: `const.ts` (cookie names, OAuth state encode/decode with the `__Host-oauth_state` nonce cookie), `types.ts`, `_core/errors.ts`. Keep client/server encodings in sync when touching it.

Path aliases (tsconfig, vite, vitest): `@` → `client/src`, `@shared` → `shared`.

### Electron (`electron/`)

Separate package (own `package.json`/lockfile) that loads the **deployed web app URL**, not the local server — sandbox on, node integration off, minimal preload. `main.cjs` needs the published domain (or `CALSYNC_DESKTOP_URL`) before `pnpm dev`/`pnpm dist` there. Installers land in `electron/release*/`.

### Database

MySQL (drizzle dialect, `drizzle/schema.ts`, migrations as SQL files in `drizzle/`). `drizzle.config.ts` requires `DATABASE_URL`. Schema covers users, appointments, recurring series, appointment types, availability windows, booking pages/confirmations/management links, calendar connections, notification templates, in-app notifications, push subscriptions, and `syncJobs`.

## Conventions

- Server tests colocate with source (`server/*.test.ts`) and run pure logic without a DB by injecting fakes (see `calendarSyncService.test.ts`, `durableWorker.test.ts`) — follow that pattern rather than requiring live MySQL.
- Security invariants established by prior audits (see `security-audit*.json`): CSRF origin check on mutating requests, HMAC-signed state for all OAuth callbacks, encrypted-at-rest calendar tokens, hashed booking-management tokens, strict CSP, tRPC path-scoped rate limits (tighter caps on OAuth, public-booking, and AI propose endpoints), and structured request logging. Don't relax these when modifying auth or calendar routes.
- User-facing strings (including zod error messages) are full sentences; the product UI is in English while project/ops docs at the root are in French.
- Splitting the `server/db.ts` monolith into domain modules (audit finding SE-17) is deliberately deferred to a dedicated refactor pass; until then, new data-access functions belong in `db.ts`.
- `scripts/*.mjs` are standalone acceptance harnesses run with `node`/`tsx`, not part of the test suite.
