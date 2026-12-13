# AI Lead Engine — Project Report and Repo Evaluation

Date: 2026-12-13. This report covers the code at commit `28dfcea` on `main` (the Phase 1 commit; there have been no changes since). Every check below was run on this date.

---

## Summary

- **The project:** a Next.js + Postgres app that finds people who need junk hauled, classifies posts with OpenAI, stores leads, shows them on a dashboard and sends a daily **email** digest.
  - Tasks 4–8 of Phase 1 work, tested on labeled sample data.
  - The two real lead sources, Craigslist and Reddit, are built but **switched off**, waiting for written platform approval.
  - There is **no Telegram code**.
- **Health:**
  - Typecheck, lint, unit tests (68/68) and the production build pass, and the built app starts and serves pages.
  - 49 of 50 integration tests pass. The one failure is a test that depends on the date, not an app bug (details in section 1.6).
- **agent-reach:** reaches Reddit and Facebook by driving a logged-in "stealth" Chrome browser built to pass bot detection. That goes against Reddit's and Meta's terms and against this project's own rules. It is a fetch tool only, with no scheduling, storage, AI filtering or Telegram. **Fit: partly, not recommended.**
- **sellbird:** a B2B cold-email platform. Its only Reddit code is a small official-API keyword search, which we already have. It has no Facebook reading and no Telegram. Its AGPL license makes reusing its code costly. **Fit: no.**
- **Recommendation:** use the **official Reddit API directly**; our module for it is already built and tested. Add a small **Telegram Bot API** notifier. Don't automate Facebook. Use Craigslist only with a written license.

---

# Part 1 — Project report

## 1.1 Goal

From `PRD.md` and `ARCHITECTURE.md`, the project's own docs:

- **The tool:** an internal tool for a junk removal business.
  - It finds people who have just posted that they need junk hauled, on Craigslist, Reddit and later Facebook groups, Nextdoor and forums.
  - AI decides whether each post is a real request, then pulls out the service type, the place mentioned, and whether it's a home or a business.
  - Duplicates are removed, and each lead is shown with a link to the original post so the team can reach out fast.
- **The pitch:** leads found before they reach paid marketplaces (Angi, Thumbtack), exclusive, and with no cost per lead.
- **Six phases:**
  1. One-source foundation.
  2. More sources and service-area matching.
  3. CRM.
  4. Automation and alerts.
  5. Analytics.
  6. Multi-tenant SaaS.
- **Phase 1 delivers:** Craigslist + Reddit discovery, AI classification, duplicate detection, a dashboard, a manual and a daily discovery run, and a daily email digest.
- **Outreach** to leads is always manual and done by a person; the PRD rules out automated contact.

**Compared with your use case** (Boston, Reddit first, LLM intent filter, leads to **Telegram**):
- The discovery → AI filter → lead pipeline matches.
- **Telegram is not in any doc and not in the code.** The docs plan email (built), plus Slack/SMS alerts in Phase 4.
- Facebook is planned for Phase 2.

## 1.2 Tech stack

| Area | What is used (version from `package.json`) |
|---|---|
| App | Next.js 14.2 (App Router), React 18, TypeScript 5 (strict), Tailwind 3.4 |
| Database | PostgreSQL. Neon in production (not connected yet); local Postgres 16 in Docker for dev and tests |
| ORM | Prisma 5.22, with 5 migrations |
| Auth | next-auth 4.24 (Auth.js): email + password (bcryptjs), optional magic-link email via Resend |
| Background jobs | Trigger.dev v4 (upgraded from v3, which has been shut down on Trigger.dev Cloud) |
| AI | OpenAI SDK 4.x, structured output validated with Zod; model `gpt-4o-mini` by default |
| Parsing | Cheerio (Craigslist RSS/HTML) |
| Email | Resend (REST API) |
| Rate limiting | Upstash Redis (login only; turned off when not configured) |
| Validation | Zod 3 everywhere input comes in |
| Tests | Vitest 2 (unit + integration against a real Postgres); real network access is blocked in all tests |

## 1.3 Folder structure

```
prisma/           schema.prisma (data model), 5 migrations, seed.ts (default org, owner login, keyword list)
src/app/          pages: /login, /leads (dashboard), /sources (admin)
src/app/api/      auth, leads, sources, discovery/run, discovery/runs, digests, digests/send-now
src/lib/          the app's logic:
  tenant.ts         forOrg(orgId): every database query is limited to one organization
  auth/             login, sessions, roles (owner/admin/member)
  sources/          access.ts (the on/off safety switch), craigslist.ts, reddit.ts, registry, config checks
  discovery/        which sources may run, run a source, store raw posts, classify a post, queue jobs
  classification/   keyword pre-filter, OpenAI classifier, result schema and "is it a lead?" rule
  classifyPost.ts   cache + classifier wrapper
  dedupe.ts         same-link and near-identical-text duplicate detection
  digest/           daily email: build it and send it
  sampleData.ts     loads the hand-written sample posts through the real pipeline (labeled SAMPLE DATA)
trigger/          Trigger.dev jobs: run a source, classify a post, daily discovery (11:00 UTC), daily digest (12:00 UTC)
fixtures/         hand-written fake Craigslist/Reddit pages and labels for tests — not real posts
tests/            unit/ (8 files), integration/ (9 files), helpers/
scripts/          load-sample-data.ts
docker/, docker-compose.yml   local Postgres on port 5434 (main DB + test DB)
```

Roughly 2,600 lines of app logic, 1,000 lines of pages and routes, 110 lines of jobs and 1,800 lines of tests.

## 1.4 Database

- **Tables (12):**
  - `organization`, `user` and `verification_token` (magic links).
  - `service_area` (not used yet) and `service_category_template` (keyword lists).
  - `source_config`, `scraper_run`, `raw_discovery_item`.
  - `classification_cache`, `lead`, `duplicate_group`, `digest_email`.
- **Organization scope:** every business table carries `org_id`, and all reads and writes go through `forOrg(orgId)`, so one organization can never see another's data. This is ready for multi-tenant use later.
- **Duplicate protection:**
  - The same post can only be stored once per source: (source, external id) is unique.
  - A link can only become one lead per organization: (org, source URL) is unique.
- **Local dev database right now:** 1 organization, 1 user (the seeded owner), 2 disabled "SAMPLE DATA" sources, 5 sample leads and 4 run records.
- **Migrations:** `prisma migrate status` reports "Database schema is up to date".

## 1.5 Environment variables (names only)

| Group | Names | Status |
|---|---|---|
| Needed to run at all | `DATABASE_URL`, `DIRECT_URL`, `NEXTAUTH_URL`, `NEXTAUTH_SECRET` | Set locally |
| First login (seed) | `DEFAULT_ORG_NAME`, `SEED_OWNER_EMAIL`, `SEED_OWNER_PASSWORD`, optional `SEED_OWNER_NAME` | Set locally. `SEED_OWNER_NAME` is read by the seed script but missing from `.env.example` |
| Tests | `TEST_DATABASE_URL` | Set locally |
| Links in emails | `APP_URL` | Optional |
| Source on/off switches | `CRAIGSLIST_LIVE_ACCESS_APPROVED`, `REDDIT_LIVE_ACCESS_APPROVED` | Both `"false"`. Only exactly `"true"` turns a source on |
| Reddit | `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET`, `REDDIT_USER_AGENT` | Not set (no approved Reddit app yet) |
| Craigslist | `SOURCE_HTTP_USER_AGENT` | Optional |
| AI | `OPENAI_API_KEY`, `OPENAI_MODEL` | Not set |
| Email | `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | Not set |
| Background jobs | `TRIGGER_PROJECT_REF`, `TRIGGER_SECRET_KEY` | Not set |
| Login rate limiting | `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Not set (needed in production) |
| Internal callbacks | `INTERNAL_TASK_SECRET` | Set, but no route uses it yet |
| Listed for later phases, not used by any code | `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `GEOCODING_PROVIDER`, `MAPBOX_ACCESS_TOKEN`, `SLACK_WEBHOOK_URL`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | — |

There is no Telegram variable anywhere.

## 1.6 What is built, half-done and missing

### Built and working (tested offline / on sample data)
- **Login:**
  - Email + password and role checks (owner/admin/member).
  - Users can't sign up themselves; the seed creates the owner.
- **Organization isolation:** enforced on every database query, with tests that prove it.
- **AI classification** (`src/lib/discovery/classifyRawItem.ts`):
  1. A free keyword pre-filter drops posts with no junk-removal words and obvious ads from hauling companies.
  2. A cache skips text that was already classified.
  3. OpenAI returns structured JSON: is it a lead, the poster's role, category, home/business, location as written, confidence.
  4. The result is validated again.
  5. Only people **asking** for removal or **giving items away** with confidence ≥ 0.5 become leads.
  - The post text is passed to the model as untrusted data.
- **Duplicate detection:** same link → one lead. Near-identical reposts are grouped under the first lead, reuse its AI result (no extra OpenAI cost) and are hidden by default.
- **Dashboard (`/leads`):**
  - Filters by status, category and property type, with paging and inline status changes.
  - Sample data is clearly labeled, and locations are shown "as written, not verified".
- **Sources page (`/sources`, admin):**
  - Add, enable or disable sources, see whether each platform is approved, use "Run discovery now", and see recent runs.
  - A source that is disabled or not approved is never fetched; it gets a "skipped" run record with the reason.
- **Daily email digest:**
  - Each team member gets the new leads since their last digest, at most one email per 20 hours, and can opt out.
  - Post text is escaped, sample leads are labeled, and every email sent is recorded.

### Half-done (code exists, never run for real)
- **Craigslist source** (`src/lib/sources/craigslist.ts`):
  - Parsers for search results, search pages and posting pages exist, tested only against hand-written fake pages.
  - It is **blocked**: Craigslist's terms require a separate written license for automated collection, and the feed returned HTTP 403.
- **Reddit source** (`src/lib/sources/reddit.ts`):
  - Official API with app login: subreddit search, several queries, skips removed/NSFW/pinned posts, and stops when the rate limit runs low.
  - It is **blocked**: Reddit's Responsible Builder Policy requires approval before any Data API use, and written approval for commercial use.
- **OpenAI, Resend and Trigger.dev:** the code is written and tested against fake responses, but no live call has ever been made (no keys). The jobs have never been deployed to Trigger.dev.
- **`POST /api/leads`** (manual lead entry) returns "501 not available" by design; it's a Phase 3 item.

### Missing
- **Telegram notifications** (your use case): nothing exists.
- **Reddit deletion sync:** Reddit requires removing stored posts that were deleted on Reddit. Not built; needed before going live.
- **Phase 2 and later:**
  - No Facebook or Nextdoor sources.
  - No geocoding or service-area matching, so every lead is marked "not in service area".
  - No lead scoring (`lead_score` is always 0) and no evidence snapshots.
  - No CRM notes, tasks or assignment; no Slack/SMS alerts or alert rules; no source-health monitor; no analytics; no billing.
- **Infrastructure:** no Playwright end-to-end tests, no CI workflow, nothing deployed (no Vercel, no Neon).

## 1.7 How to run it, and does it run?

```bash
docker compose up -d          # local Postgres on 127.0.0.1:5434
npm install
npx prisma migrate dev        # apply the 5 migrations
npm run db:seed               # default org + owner login from .env
npm run sample:load -- --fixture-classifier   # optional: 5 SAMPLE leads, no network, no AI
npm run dev                   # http://localhost:3000, sign in at /login
```
Background jobs also need `TRIGGER_PROJECT_REF` + `TRIGGER_SECRET_KEY`, then `npm run trigger:dev`.

**Results from today:**

| Check | Result |
|---|---|
| `npm run typecheck` | Pass |
| `npm run lint` (0 warnings allowed) | Pass |
| `npm test` (unit) | **68 / 68 pass** |
| `npm run test:integration` (real Postgres) | **49 / 50 pass, 1 fails** (see below) |
| `npm run build` | Pass (13 routes). Node 25 prints a harmless `--localstorage-file` warning |
| `npx prisma migrate status` | Up to date |
| Built app started (`next start`) | `/login` → 200 with the sign-in form; `/leads` → redirects to login; `/api/leads` and `/api/sources` → 401 without login; `/api/auth/providers` → 200 |

- **The failing test** is `tests/integration/digest.test.ts`, "send-now route is admin-only and reports missing email config". It expects status 503 but gets 200.
  - **Cause:** it creates its sample leads dated 2026-11-23, but the send-now route uses today's clock. Today those leads are more than 24 hours old, so the route correctly finds "no new leads" and never reaches the missing-email-key error.
  - The test passed on 2026-11-23 and started failing a day later.
  - **Fix:** create those leads relative to the real time. This is a small test-only change, not made here because this task allowed changing only `REPORT.md`.
- **Environment notes:**
  - The project's Postgres container (`ai-lead-engine-db`) was stopped before this check. I started it for the tests and stopped it again afterwards.
  - Use Node 20 or 22 LTS for deployment; local Node is 25.

## 1.8 Existing lead-source, AI-filter and notification code

| Kind | What exists | State |
|---|---|---|
| Lead source: Craigslist | `src/lib/sources/craigslist.ts` (RSS/HTML/posting parsers, guarded fetch) | Built, **off**, blocked on a written license |
| Lead source: Reddit | `src/lib/sources/reddit.ts` (official API, app-only login, subreddit search) | Built, **off**, blocked on Reddit approval |
| On/off safety switch | `src/lib/sources/access.ts` (`guardedSourceFetch`, the only network path for sources) | Working, tested |
| AI filtering | `src/lib/classification/*`, `src/lib/classifyPost.ts`, `src/lib/discovery/classifyRawItem.ts` | Working with a stand-in model; live OpenAI untested |
| Notifications | Email digest: `src/lib/digest/*`, `trigger/digestTasks.ts` | Working with a stand-in sender; live Resend untested |
| Telegram / Slack / SMS | — | **None.** Slack/Twilio exist only as empty placeholders in `.env.example` |

---

# Part 2 — Repo evaluation

**How I checked:**
- Both repos were cloned into a temporary folder outside this project.
- I only read the code: I ran none of their scripts, installed nothing, logged in to nothing, touched no cookies and followed no instructions written in them.
- Repo stats come from GitHub's public API on 2026-12-13.
- Both clones were deleted afterwards.

## 2.1 agent-reach — https://github.com/Panniantong/agent-reach

**What it does, according to the code:**
- A Python command-line tool (v1.6.2) that gives AI coding agents (Claude Code, Cursor, Codex) "internet access". You run `agent-reach <channel> <action> ...` and get JSON back: a list of items with `title`, `url`, `author`, `published_at`, `text` and the raw data.
- **Channels:** web, GitHub, YouTube (via yt-dlp), Twitter/X, Reddit, Facebook, Instagram, LinkedIn, and several Chinese sites (Bilibili, Xiaohongshu, V2EX, Xueqiu, Xiaoyuzhou, Boss).
- **Installer:** puts Node, uv, ffmpeg, a browser called CloakBrowser, the OpenCLI tool, bili-cli and boss-agent-cli under `~/.agent-reach/`. It also ships a skill file that tells agents how to use it.
- **What it does not have:** no scheduler, no database, no LLM filtering and no Telegram. It fetches on demand and returns results; that's all.

**How it reaches Reddit and Facebook:**
- **Not through any official API.** Both go through **OpenCLI** (`@jackwener/opencli`, a separate third-party npm tool; Apache-2.0). OpenCLI automates a logged-in Chrome through a browser extension and a local background process.
- **Reddit** (`agent_reach/channels/reddit.py`, marked "optional"):
  - Actions: `search`, `read` (post + top comments), `subreddit` (latest posts).
  - Each one runs `opencli reddit ... -f json` inside agent-reach's own browser.
  - The README marks Reddit as **login required**.
- **Facebook** (`agent_reach/channels/facebook.py`, marked "**experimental**"):
  - Actions: only `search` and `profile`. There is **no group-feed reading** in agent-reach.
  - Needs a facebook.com login.
- **The browser:**
  - One shared profile at `~/.agent-reach/browser/profile`, headless by default, closed after 10 minutes idle.
  - It prefers **CloakBrowser**, which describes itself on GitHub as a "Stealth Chromium that passes every bot detection test" with fingerprint patches. If that fails it falls back to your installed Chrome.
- **Logins and cookies:**
  - You log in manually in that browser.
  - `session_reuse.py` can also copy one site's cookies from another browser profile connected on your machine.
  - Requests are limited to 2 at a time per site; the code comments say this is to "keep risk control calm".
  - If a site shows a captcha or an account-risk warning, it stops rather than solving it.
- **Credentials needed:** no API keys; **a real Reddit account and a real Facebook account** logged in inside its browser.

**Maintenance:**
- Last commit 2026-12-12 (release 1.6.2); 541 commits since 2026-02-24.
- About 120k stars, 10.9k forks and 222 open issues + PRs.
- Very active, but about 80% of commits come from the maintainer's accounts ("Pnant" and "Panniantong"), so it depends heavily on one person.

**License:**
- **MIT**: we can use, change and embed it freely; we just keep the copyright notice.
- What it depends on has its own terms. OpenCLI is Apache-2.0. CloakBrowser's wrapper is MIT, but agent-reach's own docs warn that the **browser binary has a separate license and is not open source**.
- No software license gives us permission from Reddit or Meta to collect their data.

**Fit for our use case: partly — not recommended.**
- **What it can do:** return recent Reddit posts and search results as JSON, which our pipeline could classify.
- **Why it's a poor fit:**
  - **It breaks the platforms' rules.**
    - Reddit only allows automated data collection through its API under its terms.
    - Meta's terms forbid collecting data by automated means without prior permission.
    - A logged-in browser bot with a stealth browser is exactly what both prohibit.
  - **It breaks this project's own rules.** Phase 1 was approved on the condition "no proxies, browser automation, cookies, or alternative techniques to get around restrictions", and live access stays off until written approval.
  - **Facebook is the weakest part:** experimental, search and profile only, and no group posts. Group posts are where Boston junk-removal requests would actually be.
  - **It doesn't run on our stack.** It needs Python, Node and a real Chrome/CloakBrowser with a saved logged-in profile on an always-on machine. It cannot run inside Vercel or Trigger.dev Cloud.
  - **It's fragile.** It depends on OpenCLI's site adapters, which have broken before (OpenCLI 1.8.8 is explicitly excluded), on site layouts, and on one maintainer.
  - **No deletion sync is possible**, so we couldn't honor Reddit's rule to delete removed posts.

**How we would plug it in (for completeness; not recommended):**
1. Set up an always-on machine (a Mac mini, or a server with a desktop) with agent-reach installed, then run `agent-reach login reddit` and log in yourself.
2. Write a small worker that runs every 30–60 minutes and calls, for example:
   - `agent-reach reddit subreddit boston --limit 25`
   - `agent-reach reddit search "junk removal boston" --limit 25`
3. The worker maps each JSON item into our `DiscoveredItem` shape: `url` → `externalId`, `title`, `text` → `body`, `author`, `published_at` → `postedAt`.
4. It sends them to a new internal endpoint, `/api/internal/ingest`, protected by `INTERNAL_TASK_SECRET`, which already exists for this purpose in the architecture. That endpoint calls the existing `ingestItems()` and queues the existing classification job.
5. Add a new source type with its own on/off switch, plus the Telegram notifier described below.

**Risks if used:**
- Suspension of the Reddit or Facebook account used, possibly permanent.
- Breaking the platforms' terms; Meta has a history of suing scrapers.
- Silent breakage whenever OpenCLI or a site changes.
- Security: a pile of third-party binaries, and a browser profile holding your logged-in sessions on a server.
- Leads collected this way could not be shown to come from an approved source.

## 2.2 sellbird — https://github.com/ethanplusai/sellbird

**What it does, according to the code:**
- A Python app (v0.5.0, formerly "Harvey") for **B2B cold-email outreach**. It runs on your own computer with a local web dashboard (FastAPI + SQLite), a menu-bar app and an MCP server.
- **Its "Scout" agent finds companies:**
  - By business listings or search-ranking position, through Serper/TinyFish APIs.
  - By scraping DuckDuckGo/Bing/Google results with **rotating browser user-agents**.
- **Then it:**
  - Finds the decision-maker and checks their email address.
  - Uses the **Claude CLI** (with your Claude login) to write personal cold emails.
  - Sends them via Gmail/Microsoft/SMTP/Instantly, handles replies and bookings, and can text through Twilio.
- **Smaller extras:**
  - Inbound form leads.
  - A **"brand mentions" monitor** that checks Hacker News, news, Reddit, YouTube and web search every few hours.
  - Social-post drafts, which it never posts itself.

**How it reaches Reddit and Facebook:**
- **Reddit:** official API, only in `sellbird/mentions.py`, about 30 lines.
  - It logs in as an app with your own `REDDIT_CLIENT_ID` / `REDDIT_CLIENT_SECRET`.
  - It searches **all of Reddit** for an exact phrase (newest first, last day/week/month) and keeps posts that contain the phrase.
  - It identifies itself honestly ("sellbird-mentions/1.0") and runs at most every 30 minutes.
  - There is no subreddit or location targeting and no AI intent check. Results only show up in its dashboard.
- **Facebook:** **no reading at all.** `facebook.com` appears only on lists of domains to ignore, and as a profile link.
- **Craigslist / Nextdoor:** also only on ignore lists.
- **Telegram:** none.
- **Credentials:** Reddit app id + secret. Reddit's approval rules apply to sellbird exactly as they do to us.

**Maintenance:**
- Last commit on `main` 2026-12-11; 586 commits since 2026-03-11.
- About 10.9k stars and 160 open issues + PRs.
- Run by one company (Voyage Studios LLC); contributors must sign a CLA, and a hosted version is "coming soon". Actively maintained.

**License:**
- **AGPL-3.0-only** since v0.4.0. Versions up to 0.3.x (as "Harvey") were MIT.
- **What it means for us:** if we copy or adapt its code into our web app, we must publish our whole app's source code under the AGPL to everyone who uses it over the network. For a private business tool that's an unwanted obligation, so we should not copy its code.

**Fit for our use case: no.**
- It solves a different problem: emailing businesses, not finding homeowners who just asked for help.
- Its only overlapping piece, the Reddit keyword search, is a smaller version of what `src/lib/sources/reddit.ts` already does: ours targets subreddits, runs several queries, filters removed/NSFW posts and watches the rate limit.
- It has no Facebook, no Craigslist, no LLM intent filtering of posts and no Telegram.
- Its automatic cold outreach also conflicts with the PRD's "manual outreach only" rule.
- Nothing worth plugging in.

---

# Recommendation

**Use the official Reddit API directly, with the module we already have, and add a Telegram notifier. Do not use agent-reach or sellbird.**

**Why:**
1. **It's already built and tested.** `src/lib/sources/reddit.ts` does app login, subreddit search with several queries, filtering and rate-limit handling, and feeds the existing classify → dedupe → lead pipeline. Turning it on is a configuration step, not new work.
2. **It's the only Reddit route Reddit allows.** It keeps the account and the business safe, and it lets us honor the deletion rule.
3. **It fits the stack.** Plain HTTPS calls run in Trigger.dev and Vercel; no browser, no always-on machine.
4. **agent-reach would trade a one-time approval wait for ongoing ban, legal and breakage risk**, and it would break the rules this project was approved under.

**Steps, in order:**
1. **Reddit access:**
   - Apply for Reddit Data API access under the Responsible Builder Policy, describing the real use: low-volume search of Boston-area subreddits for people asking for junk removal, for a commercial business.
   - Commercial use needs Reddit's written approval, and the terms (including any fees) are set by Reddit.
   - Once approved, create the app and set `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET` and `REDDIT_USER_AGENT`.
2. **Build the Reddit deletion-sync job.** It periodically re-checks stored Reddit posts and removes the ones deleted on Reddit. It's required before go-live and can be built now.
3. **Telegram notifier.** This is a **scope change**: the docs plan email, Slack and SMS, not Telegram, so it needs your approval and a doc update first.
   - Use the official Telegram Bot API; it's free and needs only `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`.
   - Send a message right after a lead is created in the classification job (`lead_created` in `classifyRawItem`): category, home or business, the location as written, the confidence, a short snippet and the link.
   - Escape the text for Telegram and record each send.
   - It can be built and tested now with the sample data.
4. **Go live:**
   - Set `OPENAI_API_KEY` and the Trigger.dev keys.
   - Flip `REDDIT_LIVE_ACCESS_APPROVED` to `"true"` only after the written approval.
   - Configure `r/boston` plus nearby town subreddits, run it once from the Sources page and check the results against Reddit.
5. **Facebook (later):**
   - Meta removed its Groups API in 2024, so there is no official way to read group posts. Every remaining method is logged-in scraping, which Meta's terms forbid.
   - Recommendation: don't automate Facebook. Revisit only if Meta offers an approved route.
6. **Craigslist:** keep it off unless Craigslist grants a written license.
7. **If Reddit refuses access:** stop and decide which sources to use instead. Don't switch to browser automation.
