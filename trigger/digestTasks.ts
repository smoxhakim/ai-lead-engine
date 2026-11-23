// Trigger.dev (v4) — daily email digest of new leads (Resend).
import { logger, schedules } from "@trigger.dev/sdk";
import { sendDailyDigests } from "@/lib/digest/send";

/** 12:00 UTC — one hour after `discovery.daily`, so that run's leads are included. */
export const dailyDigestTask = schedules.task({
  id: "digest.daily",
  cron: "0 12 * * *",
  // A partial failure is retried; recipients already sent within 20h are skipped.
  retry: { maxAttempts: 3, minTimeoutInMs: 60_000, maxTimeoutInMs: 300_000, factor: 2 },
  run: async (payload) => {
    const results = await sendDailyDigests({ now: payload.timestamp });
    logger.info("daily digest results", { results });
    return results;
  },
});
