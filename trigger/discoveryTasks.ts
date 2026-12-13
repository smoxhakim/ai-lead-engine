// Trigger.dev (v4) task definitions — the Phase 1 discovery pipeline.
//
//   discovery.daily (cron) ─┐
//   POST /api/discovery/run ┴─► discovery.run-source ──► discovery.classify-raw-item (per new item)
//
// Safety: every path decides eligibility with evaluateSourceEligibility() before any
// network access, and runSourceScraper() re-checks it inside the run. Disabled,
// unapproved (CRAIGSLIST_/REDDIT_LIVE_ACCESS_APPROVED), sample-data and unsupported
// sources are recorded as `skipped` ScraperRuns and never fetched.
//
// A newly created lead queues `alerts.notify-lead-telegram` (trigger/alertTasks.ts) when
// Telegram is configured. Queueing never throws, so alerts cannot fail this pipeline.
//
// Later phases (not implemented here): geocodeLead / scoreLead / cross-source fuzzy
// dedupe (Phase 2), dispatchAlerts + checkSourceHealth (Phase 4), weekly report (Phase 5).
import { idempotencyKeys, logger, queue, schedules, task } from "@trigger.dev/sdk";
import { queueLeadTelegramAlert } from "@/lib/alerts/queue";
import { classifyRawItem } from "@/lib/discovery/classifyRawItem";
import { planDiscoveryForAllOrgs } from "@/lib/discovery/plan";
import { runSourceScraper } from "@/lib/discovery/runSource";

/** One concurrent run per source (callers pass concurrencyKey = sourceId). */
const sourceScraperQueue = queue({ name: "source-scrapers", concurrencyLimit: 1 });
/** Bounded parallelism for OpenAI calls. */
const classificationQueue = queue({ name: "classification", concurrencyLimit: 5 });

const BATCH_LIMIT = 500;

export const classifyRawItemTask = task({
  id: "discovery.classify-raw-item",
  queue: classificationQueue,
  retry: { maxAttempts: 3, minTimeoutInMs: 2_000, maxTimeoutInMs: 30_000, factor: 2 },
  run: async (payload: { rawItemId: string }) => {
    const result = await classifyRawItem(payload.rawItemId);
    logger.info("classified raw item", { rawItemId: payload.rawItemId, outcome: result.outcome });
    if (result.outcome === "lead_created") {
      const alert = await queueLeadTelegramAlert({
        leadId: result.leadId,
        summary: result.classification.service_summary || null,
      });
      if (!alert.queued && alert.reason !== "not_configured") {
        logger.warn("Telegram alert not queued", { leadId: result.leadId, reason: alert.reason, detail: alert.detail });
      }
    }
    return { outcome: result.outcome };
  },
});

export const runSourceScraperTask = task({
  id: "discovery.run-source",
  queue: sourceScraperQueue,
  // Never auto-retry a scrape: a refusal (403/429) from a platform is final.
  retry: { maxAttempts: 1 },
  maxDuration: 900,
  run: async (payload: { sourceId: string; trigger: "manual" | "schedule" }) => {
    const summary = await runSourceScraper(payload.sourceId);
    logger.info("source run finished", { ...summary, newRawItemIds: summary.newRawItemIds.length });

    for (let i = 0; i < summary.newRawItemIds.length; i += BATCH_LIMIT) {
      const ids = summary.newRawItemIds.slice(i, i + BATCH_LIMIT);
      await classifyRawItemTask.batchTrigger(
        await Promise.all(
          ids.map(async (rawItemId) => ({
            payload: { rawItemId },
            options: { idempotencyKey: await idempotencyKeys.create(`classify:${rawItemId}`, { scope: "global" }) },
          })),
        ),
      );
    }
    return {
      runId: summary.runId,
      status: summary.status,
      itemsFound: summary.itemsFound,
      itemsNew: summary.itemsNew,
      message: summary.message,
    };
  },
});

/** Daily discovery across all organizations (11:00 UTC ≈ 6–7am US Eastern). */
export const dailyDiscoveryTask = schedules.task({
  id: "discovery.daily",
  cron: "0 11 * * *",
  run: async (payload) => {
    const plan = await planDiscoveryForAllOrgs();
    logger.info("daily discovery plan", {
      eligible: plan.eligible.length,
      skipped: plan.skipped.map((s) => ({ sourceId: s.sourceId, reason: s.reason })),
    });
    const day = payload.timestamp.toISOString().slice(0, 10);
    for (let i = 0; i < plan.eligible.length; i += BATCH_LIMIT) {
      await runSourceScraperTask.batchTrigger(
        await Promise.all(
          plan.eligible.slice(i, i + BATCH_LIMIT).map(async ({ sourceId }) => ({
            payload: { sourceId, trigger: "schedule" as const },
            options: {
              concurrencyKey: sourceId,
              idempotencyKey: await idempotencyKeys.create(`daily-run:${sourceId}:${day}`, { scope: "global" }),
              idempotencyKeyTTL: "20h",
            },
          })),
        ),
      );
    }
    return { enqueued: plan.eligible.length, skipped: plan.skipped.length };
  },
});
