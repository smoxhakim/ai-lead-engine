// Trigger.dev (v4) alert tasks.
//
//   discovery.classify-raw-item ──(lead_created)──► alerts.notify-lead-telegram
//
// Telegram per-lead alerts were approved on 2026-12-13 (PRD Phase 1 item 9). This task
// runs apart from discovery, so a Telegram outage never fails a discovery or
// classification run: it retries on its own with backoff, and the Notification table
// guarantees each lead is announced at most once.
import { logger, queue, task } from "@trigger.dev/sdk";
import { notifyLeadOnTelegram } from "@/lib/alerts/notifyLead";

/** One message at a time: Telegram allows about 1 message/second per chat and 20/minute in groups. */
const telegramQueue = queue({ name: "telegram-alerts", concurrencyLimit: 1 });

export const notifyLeadTelegramTask = task({
  id: "alerts.notify-lead-telegram",
  queue: telegramQueue,
  // Waits of roughly 30s, 1m, 2m, 4m, 8m: rides out short outages and rate limits (429).
  retry: { maxAttempts: 6, minTimeoutInMs: 30_000, maxTimeoutInMs: 600_000, factor: 2 },
  run: async (payload: { leadId: string; summary: string | null }) => {
    const result = await notifyLeadOnTelegram(payload.leadId, { summary: payload.summary });
    if (result.outcome === "in_progress") {
      // Another attempt holds the claim (or crashed holding it); try again after the backoff.
      throw new Error("A Telegram send for this lead is already in progress; will retry");
    }
    if (result.outcome === "not_configured" && result.problem) {
      logger.warn("Telegram alerts are misconfigured", { problem: result.problem });
    }
    logger.info("telegram lead alert", { leadId: payload.leadId, outcome: result.outcome });
    return { outcome: result.outcome };
  },
});
