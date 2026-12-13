# Architecture: AI Lead Engine

## Recommended stack

- **Framework:** Next.js 14+ (App Router, TypeScript) — single codebase for dashboard UI + API routes, deployed on Vercel. One deploy target for a solo dev.
- **Database:** PostgreSQL via **Neon** (serverless, branching for safe migrations) — relational data (leads, orgs, pipeline state) is inherently relational; Postgres scales fine to Phase 6 multi-tenant volumes.
- **ORM:** Prisma — type-safe schema, migrations, works cleanly with Neon.
- **Background jobs / scraping / scheduling:** **Trigger.dev** (hosted) — cron-scheduled and on-demand tasks for scrapers, AI classification, geocoding, scoring, alerting, digests. Avoids running/maintaining a separate always-on worker server or queue infra by hand.
- **Cache / dedupe / rate limiting:** **Upstash Redis** (serverless, pay-per-request) — content-hash cache for LLM calls, scraper rate limiting, short-lived dedupe locks.
- **Object storage (evidence snapshots):** **Cloudflare R2** (S3-compatible, cheap egress) — stores HTML/screenshot snapshots of source posts.
- **AI:** OpenAI (e.g. `gpt-4o-mini`) for classification/extraction, cheap heuristic pre-filter (keyword/regex) before any LLM call to control cost. Swappable provider via a thin internal `classifyPost()` interface.
- **Geocoding:** Google Geocoding API or Mapbox Geocoding (either; pick one, abstract behind an interface).
- **Auth:** Auth.js (NextAuth) with email/magic-link + credentials, **organization-scoped from day one** (even with a single default org in Phases 1–5) so Phase 6 multi-tenancy doesn't require a data-model rewrite.
- **Email:** Resend (digests, weekly reports, transactional).
- **SMS:** Twilio (Phase 4 alerts).
- **Chat alerts:** Telegram Bot API (official HTTPS API; approved 2026-12-13 — one message per new lead from Phase 1) and Slack Incoming Webhooks (Phase 4).
- **Billing:** Stripe (Phase 6 only).
- **Hosting:** Vercel (Next.js app), Trigger.dev Cloud (jobs), Neon (DB), Upstash (Redis), Cloudflare R2 (storage). All managed/serverless — no servers for a solo dev to patch.
- **Validation:** Zod for all API input/output schemas, shared between client and server.
- **Testing:** Vitest + Playwright (e2e for dashboard flows), with scraper parsers unit-tested against saved fixture HTML.

Rationale for the job-runner choice: scraping + LLM classification is bursty, scheduled, and occasionally long-running (headless browser for Facebook/Nextdoor) — a poor fit for Vercel's serverless function timeouts. Trigger.dev gives durable, retryable, schedulable tasks without standing up and babysitting a worker box/queue, which matters a lot for a solo dev.

## Data model

All tenant-scoped tables carry `org_id` from Phase 1 onward (single default org until Phase 6), so no migration is needed to go multi-tenant later.

### Organization & users
- **Organization**: `id (uuid, pk)`, `name (text)`, `plan_tier (enum: internal|starter|pro|agency)`, `branding (jsonb, nullable)` — logo/colors for white-label, `created_at`, `updated_at`
- **User**: `id (uuid, pk)`, `org_id (fk Organization)`, `email (text, unique)`, `name (text)`, `phone (text, nullable)`, `role (enum: owner|admin|member)`, `notification_prefs (jsonb)` — channels/thresholds, `created_at`

### Configuration
- **ServiceArea**: `id (uuid, pk)`, `org_id (fk)`, `name (text)`, `shape_type (enum: radius|zip_list|polygon)`, `center_lat (numeric, nullable)`, `center_lng (numeric, nullable)`, `radius_miles (numeric, nullable)`, `zip_codes (text[], nullable)`, `polygon_geojson (jsonb, nullable)`, `active (bool)`, `created_at`
- **ServiceCategoryTemplate**: `id (uuid, pk)`, `org_id (fk, nullable = global default)`, `name (text)` e.g. "junk removal", `keywords (text[])`, `active (bool)`
- **SourceConfig**: `id (uuid, pk)`, `org_id (fk)`, `type (enum: craigslist|reddit|facebook_group|nextdoor|gbusiness_directory|forum)`, `name (text)`, `config (jsonb)` — subreddit name, CL city/section URL, FB group URL, search terms, `polling_frequency_minutes (int)`, `enabled (bool)`, `health_status (enum: ok|degraded|broken)`, `last_run_at (timestamptz, nullable)`, `created_at`

### Discovery & leads
- **ScraperRun**: `id (uuid, pk)`, `org_id (fk)`, `source_id (fk SourceConfig)`, `started_at`, `finished_at (nullable)`, `status (enum: success|partial|failed)`, `items_found (int)`, `items_new (int)`, `error_message (text, nullable)`
- **RawDiscoveryItem**: `id (uuid, pk)`, `org_id (fk)`, `source_id (fk)`, `run_id (fk ScraperRun)`, `external_id (text)` — URL or platform post id, `raw_text (text)`, `author (text, nullable)`, `posted_at (timestamptz, nullable)`, `discovered_at (timestamptz)`, `evidence_snapshot_url (text, nullable)`, `processed (bool, default false)`, unique index on `(source_id, external_id)` for cheap exact-dup detection
- **ClassificationCache**: `id (uuid, pk)`, `content_hash (text, unique)`, `model_version (text)`, `result (jsonb)`, `created_at` — keyed by normalized text hash to avoid re-paying for identical/reposted content
- **Lead**: `id (uuid, pk)`, `org_id (fk)`, `raw_item_id (fk RawDiscoveryItem)`, `source_id (fk SourceConfig)`, `source_url (text)`, `raw_text_snippet (text)`, `evidence_snapshot_url (text, nullable)`, `discovered_at (timestamptz)`, `posted_at (timestamptz, nullable)`, `ai_confidence_score (numeric 0-1)`, `intent_category (enum: hauling|cleanout|furniture_removal|construction_debris|estate_sale|moving|other)`, `property_type (enum: residential|commercial|unknown)`, `location_text (text, nullable)`, `latitude (numeric, nullable)`, `longitude (numeric, nullable)`, `resolved_city (text, nullable)`, `resolved_zip (text, nullable)`, `service_area_id (fk ServiceArea, nullable)`, `in_service_area (bool)`, `lead_score (numeric 0-100)`, `status (enum: new|reviewed|contacted|quoted|scheduled|won|lost|not_relevant|out_of_area)`, `assigned_to (fk User, nullable)`, `dedupe_group_id (fk DuplicateGroup, nullable)`, `created_at`, `updated_at`
- **DuplicateGroup**: `id (uuid, pk)`, `org_id (fk)`, `canonical_lead_id (fk Lead)`, `match_method (enum: exact_url|near_text|fuzzy_cross_source)`, `created_at`

### CRM / pipeline (Phase 3)
- **LeadNote**: `id (uuid, pk)`, `lead_id (fk)`, `user_id (fk)`, `body (text)`, `created_at`
- **LeadActivity**: `id (uuid, pk)`, `lead_id (fk)`, `user_id (fk, nullable)` — null for system events, `type (enum: status_change|note_added|assignment|contact_logged|system)`, `payload (jsonb)`, `created_at`
- **FollowUpTask**: `id (uuid, pk)`, `lead_id (fk)`, `assigned_to (fk User)`, `title (text)`, `due_at (timestamptz)`, `completed (bool)`, `completed_at (timestamptz, nullable)`, `created_at`
- **Tag**: `id (uuid, pk)`, `org_id (fk)`, `name (text)`, `color (text)`
- **LeadTag**: `lead_id (fk)`, `tag_id (fk)` — composite pk

### Alerts & reporting (Phase 4-5)
- **AlertRule**: `id (uuid, pk)`, `org_id (fk)`, `name (text)`, `condition (jsonb)` — e.g. `{min_score: 80, in_area: true}`, `channel (enum: slack|sms|email|telegram)`, `active (bool)`, `created_at`
- **Notification**: `id (uuid, pk)`, `org_id (fk)`, `lead_id (fk)`, `rule_id (fk AlertRule, nullable)`, `channel (enum: slack|sms|email|telegram)`, `status (enum: pending|sent|failed)`, `attempts (int)`, `external_message_id (text, nullable)` — e.g. Telegram message id, `sent_at (timestamptz, nullable)`, `error_message (text, nullable)`, `created_at`, `updated_at`; unique on `(lead_id, channel)` so a lead is announced at most once per channel. Built early (with the Telegram alert, approved 2026-12-13) without `rule_id`, which arrives with `AlertRule` in Phase 4. `pending` marks a send in progress so concurrent or retried attempts never double-send.
- **DigestEmail**: `id (uuid, pk)`, `org_id (fk)`, `type (enum: daily|weekly)`, `recipient (text)`, `lead_ids (uuid[])`, `sent_at (timestamptz)`
- **ScoringWeight**: `id (uuid, pk)`, `org_id (fk)`, `factor_name (text)` — e.g. `intent_strength`, `recency`, `in_area`, `property_type_match`, `weight (numeric)`, `updated_at` — feedback-loop tunable weights per Phase 5

### Billing / multi-tenant admin (Phase 6)
- **Subscription**: `id (uuid, pk)`, `org_id (fk, unique)`, `plan (text)`, `stripe_customer_id (text)`, `stripe_subscription_id (text)`, `status (enum: active|past_due|canceled)`, `current_period_end (timestamptz)`
- **UsageRecord**: `id (uuid, pk)`, `org_id (fk)`, `period (date, month granularity)`, `leads_discovered_count (int)`, `ai_calls_count (int)`, `estimated_cost_usd (numeric)`

### Relations summary
- Organization 1—N User, ServiceArea, SourceConfig, Lead, AlertRule, Tag
- SourceConfig 1—N RawDiscoveryItem, ScraperRun, Lead
- RawDiscoveryItem 1—1 Lead (a processed item that qualifies becomes a Lead)
- Lead 1—N LeadNote, LeadActivity, FollowUpTask, LeadTag, Notification
- DuplicateGroup 1—N Lead (non-canonical members point back to the group)

## System components

1. **Next.js web app** — dashboard (lead list/kanban, lead detail, source config, service areas, alert rules, analytics, admin console), plus all `/api` routes consumed by the frontend. Server components for data-heavy reads, API routes for mutations and external webhooks.
2. **Trigger.dev job layer** — the entire discovery pipeline lives here as discrete, retryable tasks:
   - `runSourceScraper(sourceId)` — per-source fetch (Craigslist RSS/HTML parse via Cheerio, Reddit API client, Playwright-driven scrape for Facebook/Nextdoor in Phase 2).
   - `classifyRawItem(rawItemId)` — cheap keyword pre-filter → cache lookup → LLM classification/extraction → writes `Lead` or discards.
   - `geocodeLead(leadId)` — resolves `location_text` to lat/lng + service-area match.
   - `scoreLead(leadId)` — rule-based + AI-confidence composite score, uses `ScoringWeight`.
   - `dedupeLead(leadId)` — exact URL check, near-text hash check, cross-source fuzzy match (embeddings or trigram similarity on title+location).
   - `notifyLeadTelegram(leadId)` — (approved 2026-12-13, built with Phase 1) sends one Telegram message for each new canonical lead that passed the AI filter; queued by `classifyRawItem` after the lead is created, retried on its own, never blocks or fails the discovery/classification run; skips leads already notified (`Notification` row).
   - `dispatchAlerts(leadId)` — evaluates `AlertRule`s, sends Slack/SMS/email/Telegram (Phase 4).
   - `sendDailyDigest()`, `sendWeeklyReport()` — scheduled cron tasks.
   - `checkSourceHealth()` — scheduled; flags `SourceConfig.health_status` and alerts admin on repeated zero/error results.
   - `recomputeScoringWeights()` — Phase 5 feedback loop, periodic batch job using won/lost outcomes.
3. **Evidence capture** — snapshot (rendered HTML or screenshot) taken at scrape time, uploaded to R2, URL stored on `RawDiscoveryItem`/`Lead`.
4. **Notification dispatcher** — thin abstraction over Telegram Bot API / Slack webhook / Twilio / Resend, called by `notifyLeadTelegram` (Phase 1) and `dispatchAlerts` (Phase 4).
5. **Analytics layer** — materialized SQL views (or scheduled aggregation job writing to summary tables) for funnel/source-ROI/team-performance reporting, avoiding expensive on-the-fly aggregation on the main tables.
6. **Admin console** (Phase 6) — tenant management, cross-tenant scraper health, usage/cost dashboard; gated by a `platform_admin` flag outside the normal org-role model.

## API design

All routes under `/api`. Unless noted, requests require an authenticated session scoped to the caller's `org_id` (enforced server-side on every query — no client-supplied org_id trusted). "Admin" = org role `owner|admin`. "Platform admin" = Phase 6 cross-tenant superuser.

### Auth
- `POST /api/auth/[...nextauth]` — Auth.js handlers (session, sign-in, magic link). Public.
- `POST /api/invite` — invite a user to the org. Auth: admin.
- `POST /api/invite/accept` — accept invite, create session. Public (token-gated).

### Leads
- `GET /api/leads` — list leads, filterable by `status`, `category`, `property_type`, `score_min`, `city/zip`, `source_id`, `assigned_to`, `tag`. Auth: member.
- `GET /api/leads/:id` — lead detail incl. notes/activity/tasks. Auth: member.
- `PATCH /api/leads/:id` — update status, assignment, property_type override. Auth: member.
- `POST /api/leads` — manual lead entry (Phase 3). Auth: member.
- `DELETE /api/leads/:id` — soft delete / mark not_relevant permanently. Auth: admin.
- `POST /api/leads/:id/notes` — add note. Auth: member.
- `GET /api/leads/:id/activity` — activity timeline. Auth: member.
- `POST /api/leads/:id/tags` / `DELETE /api/leads/:id/tags/:tagId` — tag management. Auth: member.
- `POST /api/leads/:id/tasks` — create follow-up task. Auth: member.
- `PATCH /api/tasks/:id` — complete/reschedule task. Auth: member.
- `GET /api/leads/:id/duplicates` — list grouped duplicates for a lead. Auth: member.
- `POST /api/leads/:id/merge` — manually confirm/reject a duplicate grouping. Auth: member.

### Sources & discovery
- `GET /api/sources` — list configured sources + health status. Auth: admin.
- `POST /api/sources` — add source config. Auth: admin.
- `PATCH /api/sources/:id` — update config/enable/disable. Auth: admin.
- `DELETE /api/sources/:id` — remove source. Auth: admin.
- `POST /api/discovery/run` — manually trigger discovery (one source or all); enqueues Trigger.dev task(s). Auth: admin.
- `GET /api/discovery/runs` — history of `ScraperRun`s, status, counts. Auth: admin.

### Service areas & categories
- `GET /api/service-areas` / `POST /api/service-areas` / `PATCH /api/service-areas/:id` / `DELETE /api/service-areas/:id` — Auth: admin.
- `GET /api/categories` / `POST /api/categories` / `PATCH /api/categories/:id` — service category templates. Auth: admin.

### Alerts & notifications
- `GET /api/alert-rules` / `POST /api/alert-rules` / `PATCH /api/alert-rules/:id` / `DELETE /api/alert-rules/:id` — Auth: admin.
- `GET /api/notifications` — recent sent notifications (debugging/audit). Auth: admin.
- `POST /api/notifications/test` — send a test Slack/SMS/email/Telegram message to verify config. Auth: admin. (Phase 1 ships a local `npm run telegram:test` script instead.)

### Digests & reports
- `GET /api/digests` — list sent digest emails + contents. Auth: member.
- `POST /api/digests/send-now` — manual trigger (testing). Auth: admin.
- `GET /api/reports/funnel` — discovered→contacted→quoted→won counts/rates, filterable by date range/source/city. Auth: member.
- `GET /api/reports/source-roi` — win rate and lead volume per source. Auth: member.
- `GET /api/reports/team-performance` — response time, contact rate, win rate per user. Auth: admin.
- `GET /api/reports/export` — CSV export of filtered lead set. Auth: member.

### Scoring (Phase 5)
- `GET /api/scoring/weights` / `PATCH /api/scoring/weights` — view/adjust scoring factor weights. Auth: admin.

### Internal/system (not user-facing, called by Trigger.dev tasks or webhooks, protected by shared secret header)
- `POST /api/internal/classify-callback` — optional callback if classification is dispatched async. Auth: internal secret.
- `POST /api/internal/source-health-alert` — triggered by health-check task to notify admin. Auth: internal secret.
- `POST /api/webhooks/stripe` — Stripe billing events (Phase 6). Auth: Stripe signature verification.

### Organization & billing (Phase 6)
- `GET /api/org` / `PATCH /api/org` — org settings, branding. Auth: admin.
- `GET /api/org/members` / `PATCH /api/org/members/:id` / `DELETE /api/org/members/:id` — team management. Auth: admin.
- `POST /api/billing/checkout` — create Stripe checkout session. Auth: admin.
- `GET /api/billing/subscription` — current plan/usage. Auth: admin.
- `GET /api/admin/tenants` — platform-admin list of all orgs. Auth: platform admin.
- `GET /api/admin/source-health` — cross-tenant scraper health. Auth: platform admin.
- `GET /api/admin/usage` — usage/cost per tenant. Auth: platform admin.

## External services & integrations

- **OpenAI API** — intent classification, service-type/location extraction, confidence scoring. Behind `classifyPost()` interface so provider is swappable.
- **Reddit API (official)** — subreddit search, OAuth app credentials.
- **Craigslist** — RSS/search HTML parsing (no official API); Cheerio-based parser, isolated per-source so layout breakage is contained.
- **Facebook Groups / Nextdoor (Phase 2)** — authenticated scraping via Playwright under a dedicated account; explicitly higher ToS risk — isolated behind the same `SourceConfig`/scraper-task interface so a source can be disabled without touching the rest of the system if access is revoked.
- **Google/Mapbox Geocoding** — location text → lat/lng/city/zip.
- **Resend** — daily digest, weekly report, transactional emails (invites, alerts).
- **Twilio** — SMS alerts (Phase 4).
- **Telegram Bot API** — per-lead alerts to one configured chat (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`; approved 2026-12-13). Plain HTTPS `sendMessage` calls; the bot token is a secret and is never logged.
- **Slack Incoming Webhook** — alert channel per org (Phase 4).
- **Cloudflare R2** — evidence snapshot storage, signed URLs for dashboard display.
- **Upstash Redis** — classification cache keying, per-source scrape rate limiting, short-lived locks to prevent duplicate concurrent runs.
- **Stripe** — subscription billing (Phase 6).
- **Trigger.dev** — all scheduled/background execution, retries, and run history/observability (doubles as the source-health run log alongside `ScraperRun`).

## Auth & security

- Auth.js sessions, JWT or DB-backed sessions; every API route reads `org_id` from the authenticated session — never trusts a client-supplied org id.
- Role model from day 1: `owner`, `admin`, `member` per org; Phase 6 adds `platform_admin` as a separate flag outside the org-role system.
- All mutating routes validate input with Zod schemas; reject on parse failure before touching the DB.
- Row-level tenant isolation enforced at the query layer (every Prisma query scoped by `org_id` via a shared repository helper, not left to each call site) — becomes load-bearing at Phase 6 but costs nothing to do from Phase 1.
- Internal task/webhook routes protected by a shared secret header (Trigger.dev → Next.js callbacks) or signature verification (Stripe).
- Secrets (API keys, Telegram bot token, Twilio/Stripe/OpenAI keys, DB URL) in Vercel/Trigger.dev environment variables, never in code, logs or client bundles.
- PII handling: leads contain names/approximate locations scraped from public posts. Treat as sensitive — no public API exposure, evidence snapshots and raw text are org-scoped only, add a data-retention/delete path (lead + raw item + snapshot) for compliance before Phase 6 external customers.
- Rate limiting on public-facing routes (invite accept, auth) via Upstash to prevent abuse.
- Audit trail: `LeadActivity` plus Trigger.dev run logs give enough history to debug both human actions and automated pipeline behavior.
- Platform ToS/legal risk (per PRD) is a product/legal decision, not purely technical — architecture keeps each scraper isolated and independently disable-able so dropping a non-compliant source is a config change, not a rewrite.

## Deployment

- **Next.js app** → Vercel (production + preview deployments per PR). Environment variables per environment.
- **Database** → Neon Postgres, single production branch; use Neon branching for safe schema migration testing before applying to prod via `prisma migrate deploy`.
- **Jobs** → Trigger.dev Cloud project, one environment per Vercel environment (dev/staging/prod); cron schedules configured per `SourceConfig.polling_frequency_minutes` and fixed schedules for digests/health checks.
- **Redis** → Upstash, single instance, prod + dev databases.
- **Object storage** → Cloudflare R2 bucket per environment.
- **CI** → GitHub Actions: typecheck, lint, unit tests (Vitest), Prisma migration diff check on PR; Playwright e2e against a preview deploy on merge to main.
- **Monitoring** — Vercel + Trigger.dev built-in logs/dashboards for request and job failures; Sentry (free tier is enough at this scale) for error tracking across both Next.js and Trigger.dev tasks.
- **Backups** — Neon automated point-in-time recovery; R2 versioning on the evidence bucket.
- No containers, no Kubernetes, no self-managed queue — every moving part is a managed service a solo developer can operate without on-call infra work.

## Development roadmap

### Phase 1: Single-Source Discovery Foundation
1. Project scaffold: Next.js + TypeScript + Prisma + Neon, base schema (Organization, User, SourceConfig, RawDiscoveryItem, Lead, ScraperRun), Auth.js with single default org. — 2–3 days
2. Craigslist scraper task (RSS/HTML parse via Cheerio) writing to `RawDiscoveryItem`. — 2 days
3. Reddit API scraper task (subreddit search) writing to `RawDiscoveryItem`. — 1–2 days
4. Classification task: keyword pre-filter + OpenAI call → populate `Lead` (intent_category, property_type, location_text, ai_confidence_score). — 3 days
5. Exact/near-duplicate check (URL unique index + text-hash near-match) before lead creation. — 1 day
6. Dashboard list view: filter by status/category, status update action. — 3 days
7. Manual "run discovery now" button (enqueues Trigger.dev tasks) + daily cron schedule. — 1 day
8. Daily email digest (Resend) of new leads. — 1 day
9. Telegram alert per new lead (Telegram Bot API) with summary, AI confidence score, source and post link; `Notification` table to skip already-notified leads. — 1 day *(approved scope addition, 2026-12-13)*

**Milestone:** solo dev can click "run discovery," see classified leads in a list, get a Telegram message per new lead, and get a daily email. ~2–2.5 weeks total.

### Phase 2: Multi-Source Expansion & Geographic Matching
1. Facebook Groups + Nextdoor scrapers (Playwright-based), one local marketplace/forum scraper, each as isolated `SourceConfig` entries. — 5–6 days
2. Local business/Google-results source for commercial leads. — 2–3 days
3. Geocoding task (location_text → lat/lng/city/zip) wired into classification pipeline. — 2 days
4. Service-area config UI + CRUD + `in_service_area` resolution on every new lead; out-of-area leads auto-tagged and filtered from default view. — 3 days
5. Cross-source fuzzy dedup task (trigram/embedding similarity across sources). — 3 days
6. Evidence snapshot capture (HTML/screenshot) at scrape time → R2 upload, link on lead detail. — 2 days
7. Composite scoring v1: rule-based weights (intent strength, in-area, recency, property type) combined with AI confidence, surfaced as `lead_score`. — 2 days

**Milestone:** leads from 5+ sources, geographically filtered, deduped across sources, scored and ranked. ~3 weeks.

### Phase 3: Lead Management CRM
1. Full pipeline stage model + kanban/list stage-change UI. — 3 days
2. Notes + activity timeline per lead. — 2 days
3. Follow-up tasks with due dates + "my tasks" view. — 2 days
4. Multi-user assignment UI + per-user lead views. — 2 days
5. Manual lead entry form. — 1 day
6. Tags + custom filter builder (city/service/score/source). — 2–3 days
7. Residential/commercial segmented views. — 1 day

**Milestone:** team works entirely out of the dashboard for pipeline management, no spreadsheet needed. ~2 weeks.

### Phase 4: Automated Discovery & Notifications
1. Move all sources to fully scheduled, independently configurable cron frequency. — 1–2 days
2. Alert rule engine + Slack/SMS/email/Telegram dispatch task (Telegram per-lead alerts already exist from Phase 1). — 3 days
3. Alert rule configuration UI (threshold + channel rules). — 2 days
4. Auto-assignment (round robin / territory-based) on lead creation. — 2 days
5. Source health monitor task + admin alert on repeated failure/zero-yield. — 2 days
6. Classification cost guardrails: `ClassificationCache` lookups, batching, skip-if-seen logic. — 2 days

**Milestone:** system runs unattended; team only reacts to alerts; broken scrapers self-report. ~2 weeks.

### Phase 5: Analytics & Reporting
1. Aggregation job + summary tables for leads-over-time by source/city/category. — 2–3 days
2. Funnel report (discovered→contacted→quoted→won) with stage conversion rates. — 2 days
3. Source ROI view (win % and volume per source). — 2 days
4. Team performance view (response time, contact rate, win rate). — 2 days
5. CSV export + scheduled weekly summary email/PDF. — 2 days
6. Feedback loop: `ScoringWeight` adjustment job using won/lost outcomes, admin UI to view/override weights. — 3 days

**Milestone:** owner can see which sources/channels actually produce booked revenue and scoring improves over time. ~2–2.5 weeks.

### Phase 6: Multi-Tenant Platform (SaaS Productization)
1. Signup flow + org creation (already schema-ready from Phase 1); org switcher for users in multiple orgs. — 3 days
2. Self-serve source + service-area configuration UI (already built for admin in Phase 1/2 — extend validation/guardrails for external customers, e.g. source type allowlist per plan). — 3 days
3. Configurable service category templates per org/vertical. — 2 days
4. Stripe billing integration: plans by lead volume/source count, checkout + webhook handling, `Subscription`/`UsageRecord`. — 4–5 days
5. Platform admin console: tenant list, cross-tenant source health, usage/cost dashboard. — 4 days
6. White-label branding (logo/colors on dashboard + digest emails) per org. — 2–3 days

**Milestone:** a second (non-internal) junk removal business can sign up, configure their own sources/areas, pay, and run the full pipeline independently. ~3 weeks.