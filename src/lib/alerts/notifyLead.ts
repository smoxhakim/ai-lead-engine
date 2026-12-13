import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { ConfigError, getTelegramEnv } from "@/lib/env";
import { forOrg, type OrgDb } from "@/lib/tenant";
import { formatLeadMessage } from "./leadMessage";
import { createTelegramClient, redactSecret, TelegramApiError } from "./telegram";

/**
 * Telegram alert for one new lead (approved scope addition, 2026-12-13; PRD Phase 1
 * item 9). Called by the `alerts.notify-lead-telegram` task, never inline in discovery.
 *
 * At most one message per lead: a `Notification` row (unique per lead + channel) is
 * claimed as `pending` before sending and marked `sent` afterwards, so retries and
 * concurrent attempts skip leads that were already announced.
 */

/** A `pending` claim older than this belongs to a crashed attempt and may be taken over. */
export const STALE_PENDING_MS = 60_000;

export type NotifyLeadResult =
  | { outcome: "sent"; messageId: string }
  | { outcome: "already_notified" }
  /** Another attempt holds the claim; the caller should retry later. */
  | { outcome: "in_progress" }
  /** Near-duplicate reposts are not announced; their canonical lead was. */
  | { outcome: "skipped_duplicate_lead" }
  | { outcome: "lead_not_found" }
  /** Telegram is off (`problem: null`) or misconfigured (`problem` names the variables). */
  | { outcome: "not_configured"; problem: string | null };

/** The send failed; the Notification row is marked `failed` and the message is token-free. */
export class TelegramNotifyError extends Error {
  constructor(
    message: string,
    readonly retryAfterSeconds: number | null,
  ) {
    super(message);
    this.name = "TelegramNotifyError";
  }
}

type Claim = { outcome: "claimed"; id: string } | { outcome: "already_notified" } | { outcome: "in_progress" };

async function claimNotification(orgDb: OrgDb, orgId: string, leadId: string, now: Date): Promise<Claim> {
  const existing = await orgDb.notification.findUnique({
    where: { leadId_channel: { leadId, channel: "telegram" } },
  });
  if (!existing) {
    try {
      const created = await orgDb.notification.create({
        data: { orgId, leadId, channel: "telegram", status: "pending", attempts: 1 },
        select: { id: true },
      });
      return { outcome: "claimed", id: created.id };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return { outcome: "in_progress" };
      throw error;
    }
  }
  if (existing.status === "sent") return { outcome: "already_notified" };
  if (existing.status === "pending" && now.getTime() - existing.updatedAt.getTime() < STALE_PENDING_MS) {
    return { outcome: "in_progress" };
  }
  // Take over a failed (or stale pending) row; `attempts` acts as the version so only one wins.
  const { count } = await orgDb.notification.updateMany({
    where: { id: existing.id, status: existing.status, attempts: existing.attempts },
    data: { status: "pending", attempts: { increment: 1 }, errorMessage: null },
  });
  return count === 1 ? { outcome: "claimed", id: existing.id } : { outcome: "in_progress" };
}

export async function notifyLeadOnTelegram(
  leadId: string,
  options: { summary?: string | null; now?: Date } = {},
): Promise<NotifyLeadResult> {
  let config: ReturnType<typeof getTelegramEnv>;
  try {
    config = getTelegramEnv();
  } catch (error) {
    if (error instanceof ConfigError) return { outcome: "not_configured", problem: error.message };
    throw error;
  }
  if (!config) return { outcome: "not_configured", problem: null };

  if (!z.string().uuid().safeParse(leadId).success) return { outcome: "lead_not_found" };
  // System lookup to learn the lead's org; everything after is org-scoped.
  const owner = await db.lead.findUnique({ where: { id: leadId }, select: { orgId: true } });
  if (!owner) return { outcome: "lead_not_found" };
  const orgDb = forOrg(owner.orgId);
  const lead = await orgDb.lead.findUnique({
    where: { id: leadId },
    include: { source: { select: { name: true, type: true } } },
  });
  if (!lead) return { outcome: "lead_not_found" };
  if (lead.dedupeGroupId) return { outcome: "skipped_duplicate_lead" };

  const claim = await claimNotification(orgDb, owner.orgId, leadId, options.now ?? new Date());
  if (claim.outcome !== "claimed") return claim;

  let messageId: number;
  try {
    ({ messageId } = await createTelegramClient(config.botToken).sendMessage(
      config.chatId,
      formatLeadMessage(lead, options.summary),
    ));
  } catch (error) {
    const message = redactSecret(error instanceof Error ? error.message : String(error), config.botToken).slice(0, 500);
    await orgDb.notification.update({ where: { id: claim.id }, data: { status: "failed", errorMessage: message } });
    throw new TelegramNotifyError(message, error instanceof TelegramApiError ? error.retryAfterSeconds : null);
  }

  // Recorded outside the send's try: a DB hiccup here must not mark a delivered message as failed.
  await orgDb.notification.update({
    where: { id: claim.id },
    data: { status: "sent", sentAt: new Date(), externalMessageId: String(messageId), errorMessage: null },
  });
  return { outcome: "sent", messageId: String(messageId) };
}
