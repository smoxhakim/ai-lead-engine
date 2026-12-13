# TODO — Phased Roadmap

## Phase 1: Single-Source Discovery Foundation
> **Status: INCOMPLETE.** Tasks 2 and 3 are blocked on written platform approval. Phase 1 is complete only after both are approved, enabled, and pass live verification. Tasks 4–8 are verified offline with labeled SAMPLE data.
- [x] Project scaffold: Next.js + Prisma + Neon, base schema, Auth.js single default org
  - Verified on local Postgres 16 (docker compose). Neon needs `DATABASE_URL` (pooled) + `DIRECT_URL` (direct) in Vercel.
- [ ] Craigslist scraper task -> RawDiscoveryItem — **BLOCKED — awaiting written platform approval**
  - Craigslist Terms of Use prohibit automated collection without a separate written license; the RSS endpoint returned HTTP 403 ("request blocked").
  - Built offline only: `src/lib/sources/craigslist.ts` (Cheerio RSS/HTML/posting parsers), hard guard `CRAIGSLIST_LIVE_ACCESS_APPROVED` (default off). Tested against hand-written fixtures only — NOT verified against live Craigslist.
- [ ] Reddit API scraper task -> RawDiscoveryItem — **BLOCKED — awaiting written platform approval**
  - Reddit's Responsible Builder Policy requires explicit approval before any Data API access, and written approval for commercial use.
  - Built offline only: `src/lib/sources/reddit.ts` (OAuth client-credentials, subreddit search, rate-limit headroom stop), hard guard `REDDIT_LIVE_ACCESS_APPROVED` (default off). Tested against a hand-written fixture only — NOT verified against the live API.
  - Before go-live: Reddit requires deleting stored content that is deleted on Reddit (deletion-sync job not yet built).
- [x] Classification task (keyword pre-filter + OpenAI) -> Lead
  - Verified offline with sample data and a stubbed LLM (pre-filter, cache, validation, lead creation, org isolation); OpenAI request format checked against a stubbed HTTP response.
  - Live OpenAI call not yet run — needs `OPENAI_API_KEY` (model via `OPENAI_MODEL`, default `gpt-4o-mini`).
- [x] Exact/near-duplicate detection before lead creation
  - Exact: RawDiscoveryItem (source_id, external_id) unique + Lead (org_id, source_url) unique + pre-creation URL check.
  - Near-text: 64-bit word SimHash (`lead.text_fingerprint`), Hamming ≤ 10 within 30 days → `DuplicateGroup` (near_text); duplicates keep their own evidence, reuse the canonical classification (no extra LLM call), and are hidden from the default lead list. Verified with sample data.
- [x] Dashboard list view w/ filters + status update
  - `/leads` (status/category/property filters, pagination, near-duplicates hidden by default, inline status update via `PATCH /api/leads/:id`), `GET /api/leads` with Zod-validated filters. Verified with integration tests and in the browser using SAMPLE data (labeled in the UI).
- [x] Manual "run discovery now" + daily cron
  - `POST /api/discovery/run` (admin) + Sources page button; Trigger.dev v4 tasks `discovery.run-source`, `discovery.classify-raw-item`, scheduled `discovery.daily` (11:00 UTC). Disabled / unapproved / sample / unsupported sources are never enqueued and get a `skipped` ScraperRun with the reason (verified in tests and in the browser).
  - Trigger.dev upgraded v3 → v4 (v3 is shut down on Trigger.dev Cloud). Tasks have not been deployed or run on Trigger.dev yet — needs `TRIGGER_PROJECT_REF` + `TRIGGER_SECRET_KEY`.
- [x] Daily email digest (Resend)
  - Trigger.dev scheduled `digest.daily` (12:00 UTC) + `POST /api/digests/send-now` (admin) + `GET /api/digests`; per-member digest of new canonical leads since their last digest, HTML-escaped, SAMPLE leads labeled, once per 20h guard, recorded in `DigestEmail`. Verified with sample data and a stubbed sender; Resend request format checked against a stubbed HTTP response.
  - No live email sent yet — needs `RESEND_API_KEY` + a verified `RESEND_FROM_EMAIL` domain.
- [x] Telegram alert per new lead (Telegram Bot API) — *approved scope addition, 2026-12-13*
  - One message per new canonical lead that passes the AI filter: summary, AI confidence score, source, link to the post. Reads `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID`; never logs or commits them.
  - Skips leads already notified (`Notification` table, unique per lead + channel); a Telegram outage never fails the discovery/classification run.
  - Does not change source access: Craigslist and Reddit stay switched off.
  - Trigger.dev task `alerts.notify-lead-telegram` (queued by `discovery.classify-raw-item` when a lead is created; retries with backoff). Setup helpers: `npm run telegram:chats`, `npm run telegram:test`.
  - Verified with the Telegram API mocked (message content, escaping, once-per-lead under retries and races, outage recovery, token redaction, org scoping, classification unaffected when alerts fail). No live Telegram message sent yet — needs `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID`.

## Phase 2: Multi-Source Expansion & Geographic Matching
- [ ] Facebook Groups + Nextdoor scrapers (Playwright)
- [ ] Local business/Google-results source for commercial leads
- [ ] Geocoding task (location_text -> lat/lng/city/zip)
- [ ] Service-area config UI + in_service_area resolution
- [ ] Cross-source fuzzy dedup task
- [ ] Evidence snapshot capture -> R2
- [ ] Composite scoring v1 (rules + AI confidence)

## Phase 3: Lead Management CRM
- [ ] Full pipeline stage model + kanban UI
- [ ] Notes + activity timeline
- [ ] Follow-up tasks with due dates
- [ ] Multi-user assignment
- [ ] Manual lead entry form
- [ ] Tags + custom filter builder
- [ ] Residential/commercial segmented views

## Phase 4: Automated Discovery & Notifications
- [ ] Fully scheduled per-source cron frequency
- [ ] Alert rule engine + Slack/SMS/email/Telegram dispatch (Telegram per-lead alerts exist from Phase 1)
- [ ] Alert rule config UI
- [ ] Auto-assignment (round robin/territory)
- [ ] Source health monitor + admin alerts
- [ ] Classification cost guardrails (cache, batching)

## Phase 5: Analytics & Reporting
- [ ] Aggregation job + summary tables
- [ ] Funnel report (discovered->contacted->quoted->won)
- [ ] Source ROI view
- [ ] Team performance view
- [ ] CSV export + weekly summary email
- [ ] Scoring weight feedback loop

## Phase 6: Multi-Tenant Platform
- [ ] Signup flow + org creation + org switcher
- [ ] Self-serve source/service-area config UI
- [ ] Configurable service category templates
- [ ] Stripe billing integration
- [ ] Platform admin console
- [ ] White-label branding
