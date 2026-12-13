# AI Lead Engine

Internal AI-powered lead discovery & qualification platform for junk removal businesses. See `PRD.md` and `ARCHITECTURE.md` for full product/architecture context, and `TODO.md` for roadmap status.

> **Phase 1 status:** incomplete. Tasks 2 (Craigslist) and 3 (Reddit) are **BLOCKED — awaiting written platform approval**. Their modules are built but live access is disabled by hard server-side guards. Everything else runs on clearly labeled **sample data** from hand-written fixtures.

## Stack
- Next.js 14 (App Router, TypeScript) — dashboard UI + API routes
- PostgreSQL (Neon in production) + Prisma 5
- Auth.js (NextAuth v4) — credentials + optional email magic link, org-scoped
- Trigger.dev **v4** — discovery runs, classification, daily schedules (v3 is shut down on Trigger.dev Cloud)
- OpenAI — lead intent classification behind `classifyPost()`
- Resend — daily digest and magic-link email
- Telegram Bot API — one alert message per new lead (approved 2026-12-13)
- Cheerio — Craigslist RSS/HTML parsing · Upstash Redis — login rate limiting

## How discovery works
```
discovery.daily (Trigger.dev cron 11:00 UTC) ─┐
"Run discovery now" (POST /api/discovery/run) ─┴─► planDiscovery: eligible? ──no──► ScraperRun "skipped" (+reason), no network
                                                        │yes
                                                        ▼
                         discovery.run-source ─► source module (guarded fetch) ─► RawDiscoveryItem (unique per source+URL)
                                                        ▼
                         discovery.classify-raw-item ─► keyword pre-filter ─► duplicate checks (URL, SimHash) ─► cache ─► OpenAI ─► Lead
                                                        ▼ (new lead, Telegram configured)
                         alerts.notify-lead-telegram ─► one Telegram message per lead ─► Notification (skips already-notified leads)
digest.daily (12:00 UTC) ─► Resend email of new canonical leads ─► DigestEmail
```
A source is eligible only if it is enabled, not a sample-data source, implemented in Phase 1, **and** its approval flag (`CRAIGSLIST_LIVE_ACCESS_APPROVED` / `REDDIT_LIVE_ACCESS_APPROVED`) is exactly `"true"`. `guardedSourceFetch()` re-checks the flag on every request.

## Structure
```
prisma/schema.prisma           Data model (see ARCHITECTURE.md > Data model)
prisma/seed.ts                 Default org + owner login + default keyword template
src/lib/tenant.ts              forOrg(orgId) — org-scoped Prisma client used for all tenant data
src/lib/auth/                  Auth.js options, credentials, magic-link adapter, session/role guards
src/lib/sources/               access.ts (approval guard), craigslist.ts, reddit.ts, registry, config validation
src/lib/discovery/             plan (eligibility + skip records), runSource, ingest, classifyRawItem, enqueue
src/lib/classification/        keyword pre-filter, OpenAI structured-output classifier, schema
src/lib/dedupe.ts              exact URL + SimHash near-duplicate detection
src/lib/digest/                digest rendering + sending
src/lib/alerts/                Telegram Bot API client, lead message format, notifier (at most once per lead), task queueing
src/lib/sampleData.ts          SAMPLE DATA loader (fixtures → real pipeline)
trigger/                       Trigger.dev v4 tasks (discoveryTasks.ts, alertTasks.ts, digestTasks.ts); trigger.config.ts at root
fixtures/                      Hand-written test fixtures — not real posts (see fixtures/README.md)
tests/unit, tests/integration  Vitest; integration tests use a real Postgres test DB; real network is blocked in tests
```

## Local setup
1. `cp .env.example .env` and fill in values (see comments in the file). Keep both `*_LIVE_ACCESS_APPROVED` flags `"false"`.
2. `docker compose up -d` — local Postgres 16 on port 5434 (`ai_lead_engine` + `ai_lead_engine_test`).
3. `npm install`
4. `npx prisma migrate dev` — applies migrations to `DATABASE_URL`.
5. `npm run db:seed` — default org, owner login (`SEED_OWNER_EMAIL` / `SEED_OWNER_PASSWORD`), default keyword template.
6. Optional sample data: `npm run sample:load` (classifies with OpenAI; needs `OPENAI_API_KEY`) or `npm run sample:load -- --fixture-classifier` (hand-written labels, no AI, no network). Sample leads are labeled **SAMPLE DATA** everywhere.
7. `npm run dev` — app at `http://localhost:3000` (sign in at `/login`).
8. Background jobs: set `TRIGGER_PROJECT_REF` + `TRIGGER_SECRET_KEY`, then `npm run trigger:dev`.
9. Optional Telegram alerts: create a bot with @BotFather, put its token in `TELEGRAM_BOT_TOKEN`, message the bot (or add it to a group and post there), run `npm run telegram:chats` to find the chat id, put it in `TELEGRAM_CHAT_ID`, then `npm run telegram:test`. Set both variables in the Trigger.dev environment too (the alert task runs there). Leave both empty to keep alerts off. Never commit the token.

## Checks
`npm run typecheck` · `npm run lint` · `npm test` (unit) · `npm run test:integration` (resets `TEST_DATABASE_URL`) · `npm run build`

## Going live with a source (after written approval)
1. Record the approval, then set the platform's flag to `"true"` in the server environment (Vercel **and** Trigger.dev).
2. Reddit also needs `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET`, `REDDIT_USER_AGENT`, and a deletion-sync job (Reddit requires removing content deleted on Reddit) before go-live.
3. Run the source once manually from the Sources page and verify results against the live platform before relying on it.

## Telegram alerts
- One message per new lead that passes the AI filter: summary (from the AI), AI confidence score, source, and a link to the post. Near-duplicate reposts and sample data are not announced.
- A `Notification` row (unique per lead + channel) guarantees a lead is announced at most once, even across retries.
- Alerts run in their own Trigger.dev task with retries: if Telegram is down, discovery and classification still succeed, and the alert is retried with backoff (about 15 minutes in total) and recorded as `failed` if it never gets through.
- Alerts don't change source access: Craigslist and Reddit stay off until their approval flags are set.

## Notes
- Every tenant table is `org_id`-scoped. Use `forOrg(orgId)` / `getOrgContext().db` — never the raw `db` client — for tenant data.
- Extracted locations are shown "as written · not verified"; no lead is marked in-service-area until Phase 2 geocoding.
- Users cannot self-register; accounts are created by the seed (and invites, later).
- Production: Neon `DATABASE_URL` (pooled) + `DIRECT_URL` (direct), `npm run db:deploy`, Upstash for login rate limiting.
