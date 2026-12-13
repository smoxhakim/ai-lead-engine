import { idempotencyKeys, tasks } from "@trigger.dev/sdk";
import { getTelegramEnv } from "@/lib/env";
import type { notifyLeadTelegramTask } from "../../../trigger/alertTasks";

export const NOTIFY_LEAD_TELEGRAM_TASK_ID = "alerts.notify-lead-telegram";

export type QueueLeadAlertResult =
  | { queued: true }
  | { queued: false; reason: "not_configured" | "misconfigured" | "queue_failed"; detail?: string };

/**
 * Queues the Telegram alert for a lead that was just created. Runs inside the
 * classification task and NEVER throws: an alert problem (Telegram or Trigger.dev
 * unavailable, bad config) must not fail classification or the discovery run.
 * The alert task retries on its own; the global idempotency key queues it once per lead.
 */
export async function queueLeadTelegramAlert(input: { leadId: string; summary: string | null }): Promise<QueueLeadAlertResult> {
  try {
    if (!getTelegramEnv()) return { queued: false, reason: "not_configured" };
  } catch (error) {
    // ConfigError messages name the variables only, never their values.
    return { queued: false, reason: "misconfigured", detail: error instanceof Error ? error.message : String(error) };
  }
  try {
    await tasks.trigger<typeof notifyLeadTelegramTask>(NOTIFY_LEAD_TELEGRAM_TASK_ID, input, {
      idempotencyKey: await idempotencyKeys.create(`telegram-lead:${input.leadId}`, { scope: "global" }),
      tags: [`lead_${input.leadId}`],
    });
    return { queued: true };
  } catch (error) {
    return { queued: false, reason: "queue_failed", detail: error instanceof Error ? error.message : String(error) };
  }
}
