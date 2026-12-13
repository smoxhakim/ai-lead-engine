# PRD: AI Lead Engine

## Problem
Junk removal businesses win jobs by being first to contact someone who just realized they need a truck and two guys this week. That demand shows up scattered across Craigslist, Facebook groups, Nextdoor, Reddit, and local forums — not in any one place, and not labeled "I need junk removal." Right now, finding these posts means someone manually scrolling community groups and marketplaces every day, which doesn't scale, gets skipped when the business gets busy (exactly when it matters most), and misses posts that use indirect language ("need to clear out my dad's garage," "moving, don't want to haul this stuff"). The result: slower response times, missed jobs, and new customer acquisition that depends entirely on paid ads or word of mouth.

## Target user & job-to-be-done
Primary user: the owner/dispatcher of a junk removal business (or a small sales/ops team of 1-3 people) who is responsible for finding and booking new jobs.

Job-to-be-done: "Show me, every day, the people in my service area who just said they need junk hauled — with enough context that I can reach out immediately — without me having to manually check ten different websites and Facebook groups."

## Value proposition (the wedge)
Every competitor tool in this space is either a generic social listening tool (not tuned for local service intent) or a paid-lead marketplace (Angi, Thumbtack — expensive, shared leads, race-to-the-bottom). AI Lead Engine finds leads before they ever hit a marketplace, directly from where people are organically asking for help, and hands them over exclusively with the original post as proof. The wedge is speed + exclusivity + zero cost-per-lead (versus $20-80/lead on marketplaces) — at the cost of needing AI to do the filtering a human would otherwise do.

## Product vision (the full build)
The finished product continuously scans a configured set of public sources (local subreddits, Craigslist, Facebook groups, Nextdoor, neighborhood forums, local business directories) for posts and comments that indicate someone wants junk removal, hauling, or cleanout services. An AI pipeline classifies intent, extracts location and service type, scores each lead on likelihood-to-convert and fit (residential vs. commercial, in-service-area vs. not), and deduplicates against everything already captured. Every lead lands in a CRM-style dashboard with the original source text, a link back to it, a confidence score, and a status the team moves through a pipeline (new → contacted → quoted → won/lost). The system runs discovery automatically on a schedule, pushes daily/real-time alerts for high-priority leads, and reports on lead volume, source performance, and conversion over time — so the business can see which channels are actually producing booked jobs, not just noise.

## Phased delivery

### Phase 1: Single-Source Discovery Foundation
**Goal:** Prove the core loop — find real leads from one source, classify them with AI, and let a human act on them — before investing in scale.

1. Scraper/poller for one high-signal source (Craigslist "for free"/services/community sections for the target metro, via RSS/search).
2. Scraper/poller for one additional free-API source (local subreddit search via Reddit API).
3. AI classification pipeline (LLM call) that scores each post for junk-removal intent and extracts: service type (hauling, cleanout, furniture removal, etc.), rough location mention, residential/commercial signal.
4. Basic exact/near-duplicate detection (same URL or near-identical text) so the same post isn't shown twice.
5. Lead storage with: source, source URL, raw text snippet, timestamp discovered, detected category, AI confidence score.
6. Dashboard (list view) to browse leads, filter by status/category, and mark status (new, contacted, won, lost, not relevant).
7. Manual "run discovery now" trigger plus a daily scheduled job (cron) that runs discovery automatically.
8. Simple email digest sent once a day with new leads found.
9. Telegram alert for each new lead that passes the AI filter — one message per lead with a short summary, the AI confidence score, the source, and a link to the original post — sent to one configured Telegram chat via the official Telegram Bot API. *(Approved scope addition, 2026-12-13: Telegram is an approved alert channel.)*

### Phase 2: Multi-Source Expansion & Geographic Matching
**Goal:** Widen the net and make sure leads are actually inside the service area before anyone sees them.

1. Add Nextdoor, Facebook Groups (via manually configured group list + authenticated scraping/API where available), and one local marketplace/forum source.
2. Add a general local-business directory/Google-results source for commercial property manager and business leads (office cleanouts, estate sales, construction debris).
3. Location extraction upgrade: geocode extracted location text to lat/long and resolve to a zip/city.
4. Service-area configuration: define coverage zones/radius; leads outside the area are auto-flagged as out-of-area instead of surfaced as actionable.
5. Cross-source fuzzy deduplication (same person/listing posted to multiple groups or reposted).
6. Source evidence capture: store a snapshot (screenshot or cached HTML/text) at discovery time so evidence survives if the original post is deleted.
7. Initial lead scoring model (rule-based + AI confidence) combining: intent strength, in/out of service area, recency, residential vs. commercial.

### Phase 3: Lead Management CRM
**Goal:** Turn the lead list into a real sales pipeline the team actually works out of.

1. Full pipeline/stage management (new → reviewed → contacted → quoted → scheduled → won/lost) with drag-or-click stage changes.
2. Notes and activity timeline per lead (who contacted, when, what was said).
3. Follow-up reminders/tasks with due dates.
4. Assignment of leads to team members (for when it's more than just the owner).
5. Manual lead entry (for leads found offline/by phone, so one tool holds all pipeline data).
6. Tagging and custom filters (by city, service type, score range, source).
7. Residential vs. commercial segmentation surfaced throughout (separate views/filters).

### Phase 4: Automated Discovery & Notifications
**Goal:** Remove the human from the discovery loop entirely — the system watches and alerts, the team just responds.

1. Fully automated, scheduled discovery runs across all configured sources (configurable frequency, e.g., every 2 hours).
2. Real-time/near-real-time alerting for high-score leads (Slack, Telegram, and/or SMS/email) instead of waiting for the daily digest. Telegram per-lead alerts already exist from Phase 1 (item 9); this phase adds rules, thresholds and the other channels.
3. Configurable alert rules (e.g., "alert immediately if score > 80 and in-area," "daily digest only for scores 40-80").
4. Auto-assignment rules (round robin or by territory) when multiple team members are active.
5. Source health monitoring: detect when a scraper breaks (site layout change, API change) and alert the admin instead of silently returning zero leads.
6. Rate-limit/cost guardrails on AI classification calls (batching, caching, skip re-classification of seen content).

### Phase 5: Analytics & Reporting
**Goal:** Prove which sources and lead types are actually generating booked revenue, and make the system self-optimizing.

1. Dashboard: leads discovered over time, by source, by city/zone, by category.
2. Conversion funnel reporting (discovered → contacted → quoted → won) with rates at each stage.
3. Source ROI view: which sources produce the highest percentage of won jobs (to justify dropping/adding sources).
4. Team performance view (response time, contact rate, win rate per team member).
5. Exportable reports (CSV) and a scheduled weekly summary email/PDF for the owner.
6. Feedback loop: outcomes (won/lost) feed back into the scoring model's weighting so scoring improves over time.

### Phase 6: Multi-Tenant Platform (SaaS Productization)
**Goal:** Turn the internal tool into a product other junk removal (and adjacent local-service) businesses can run themselves.

1. Account/organization model: multiple tenants, each with their own sources, service areas, team, and data isolation.
2. Self-serve source and service-area configuration UI (no code changes needed per customer).
3. Configurable service category templates (junk removal, moving, dumpster rental, demolition debris) so the same engine serves adjacent verticals.
4. Billing and subscription management (plan tiers by lead volume/source count).
5. Admin console for managing tenants, monitoring scraper health across all customers, and usage/cost tracking per tenant.
6. White-label option (custom branding on dashboard and digest emails) for agencies or franchise groups managing multiple locations.

## Success metrics
- Qualified leads surfaced per week (score above threshold, in-area) — target meaningfully higher than current manual prospecting volume.
- Time from post discovery to team contact (target: under 2 hours for high-score leads by Phase 4).
- Lead-to-booked-job conversion rate, tracked per source, to justify ongoing source investment.
- Cost per booked job sourced through the engine vs. cost per lead from paid marketplaces (target: materially below marketplace rates once AI/infra costs are included).
- Classification precision: % of surfaced leads marked "relevant" by a human reviewer (target 70%+ by Phase 2, 85%+ by Phase 5) — this is the metric that determines whether the team trusts and uses the tool at all.
- Scraper uptime/source health (% of configured sources successfully returning data on each scheduled run).

## Risks & assumptions
- **Platform ToS risk**: Facebook, Nextdoor, and similar platforms actively prohibit or restrict scraping; accounts/IPs used for collection can be rate-limited or banned, and this is a real legal/ToS gray area that needs ongoing attention (official APIs where possible, manual/authenticated access with caution elsewhere, and a plan B if a source has to be dropped).
- **Scraper fragility**: every source is a site the team doesn't control; layout and policy changes will break scrapers regularly. Phase 4's source health monitoring is load-bearing, not optional polish.
- **AI misclassification**: false positives (noise flagged as leads) erode trust fast; false negatives (missed real leads) are invisible and hard to measure. Precision needs active tuning and human-in-the-loop feedback, especially before Phase 5's auto-learning loop.
- **Contact compliance**: once a lead is identified, how the business reaches out (cold DM, phone, email) has its own legal exposure (platform messaging rules, TCPA if SMS/calls are involved later). This PRD assumes manual, human-initiated outreach only — no automated contact of leads.
- **LLM cost at scale**: classifying every scraped post/comment through an LLM gets expensive as source count and post volume grow; caching, pre-filtering with cheap heuristics before the LLM call, and batching are assumed necessary by Phase 2-3.
- **Data/privacy**: leads are built from public posts about private individuals; storing personal data (names, approximate location, needs) requires basic data handling discipline even as an internal tool, and becomes a compliance requirement once Phase 6 sells this to other businesses.
- **Solo dev bandwidth**: maintaining many independent scrapers plus an AI pipeline plus a CRM is a lot of surface area for one person; the phased order deliberately front-loads the fewest, highest-signal sources so maintenance burden grows in step with proven value, not ahead of it.
- **Assumption**: initial deployment targets a single metro/service area; multi-region support is implicitly covered by the service-area configuration in Phase 2 but isn't stress-tested until Phase 6 multi-tenant work.