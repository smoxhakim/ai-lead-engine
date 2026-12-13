import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { notifyLeadOnTelegram, STALE_PENDING_MS, TelegramNotifyError } from "@/lib/alerts/notifyLead";
import { db } from "@/lib/db";
import { forOrg } from "@/lib/tenant";
import { createLead, createOrg, createSource, resetDatabase } from "../helpers/db";
import { FAKE_BOT_TOKEN, FAKE_CHAT_ID, fetchBody, fetchUrl, stubTelegramEnv, telegramError, telegramOk } from "../helpers/telegram";

const SUMMARY = "Needs a couch and a mattress hauled from a Somerville apartment on Saturday.";

async function seed() {
  const org = await createOrg("Acme Hauling");
  const source = await createSource(org.id, { type: "reddit", name: "r/boston", config: { subreddit: "boston" } });
  const lead = await createLead(org.id, source.id, {
    sourceUrl: "https://www.reddit.com/r/boston/comments/abc123/need_couch_gone/",
    rawTextSnippet: "Moving out Saturday, need someone to haul away a couch and a mattress.",
    intentCategory: "furniture_removal",
    propertyType: "residential",
    locationText: "Somerville",
    aiConfidenceScore: 0.87,
  });
  return { org, source, lead };
}

const notificationFor = (leadId: string) =>
  db.notification.findUnique({ where: { leadId_channel: { leadId, channel: "telegram" } } });

describe("Telegram lead alerts (real DB, Telegram API mocked)", () => {
  beforeEach(async () => {
    await resetDatabase();
    stubTelegramEnv();
  });
  afterAll(() => db.$disconnect());

  it("sends one message with summary, score, source and post link, and records it", async () => {
    const { org, lead } = await seed();
    vi.mocked(fetch).mockResolvedValue(telegramOk({ message_id: 42 }));

    expect(await notifyLeadOnTelegram(lead.id, { summary: SUMMARY })).toEqual({ outcome: "sent", messageId: "42" });

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetchUrl()).toBe(`https://api.telegram.org/bot${FAKE_BOT_TOKEN}/sendMessage`);
    const body = fetchBody();
    expect(body).toMatchObject({ chat_id: FAKE_CHAT_ID, parse_mode: "HTML" });
    expect(body.text).toContain(`<b>Summary:</b> ${SUMMARY}`);
    expect(body.text).toContain("<b>Score:</b> 87% AI confidence");
    expect(body.text).toContain("<b>Source:</b> r/boston (Reddit)");
    expect(body.text).toContain('<a href="https://www.reddit.com/r/boston/comments/abc123/need_couch_gone/">');

    expect(await notificationFor(lead.id)).toMatchObject({
      orgId: org.id,
      status: "sent",
      attempts: 1,
      externalMessageId: "42",
      errorMessage: null,
      sentAt: expect.any(Date),
    });
  });

  it("skips a lead that was already notified", async () => {
    const { lead } = await seed();
    vi.mocked(fetch).mockResolvedValue(telegramOk({ message_id: 42 }));
    await notifyLeadOnTelegram(lead.id, { summary: SUMMARY });

    expect(await notifyLeadOnTelegram(lead.id, { summary: SUMMARY })).toEqual({ outcome: "already_notified" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await db.notification.count()).toBe(1);
  });

  it("sends exactly once when two attempts race for the same lead", async () => {
    const { lead } = await seed();
    vi.mocked(fetch).mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return telegramOk({ message_id: 7 });
    });

    const outcomes = (await Promise.all([notifyLeadOnTelegram(lead.id), notifyLeadOnTelegram(lead.id)])).map((r) => r.outcome);

    expect(outcomes.sort()).toEqual(["in_progress", "sent"]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("records a failure when Telegram is down, then sends on a later attempt", async () => {
    const { lead } = await seed();
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError("fetch failed"));

    const error = await notifyLeadOnTelegram(lead.id, { summary: SUMMARY }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TelegramNotifyError);
    expect(await notificationFor(lead.id)).toMatchObject({
      status: "failed",
      attempts: 1,
      sentAt: null,
      errorMessage: "Telegram sendMessage request failed: fetch failed",
    });

    vi.mocked(fetch).mockResolvedValueOnce(telegramOk({ message_id: 43 }));
    expect(await notifyLeadOnTelegram(lead.id, { summary: SUMMARY })).toEqual({ outcome: "sent", messageId: "43" });
    expect(await notificationFor(lead.id)).toMatchObject({ status: "sent", attempts: 2, errorMessage: null, externalMessageId: "43" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("passes on Telegram's retry-after hint (429)", async () => {
    const { lead } = await seed();
    vi.mocked(fetch).mockResolvedValueOnce(telegramError(429, "Too Many Requests: retry after 12", 12));
    await expect(notifyLeadOnTelegram(lead.id)).rejects.toMatchObject({ name: "TelegramNotifyError", retryAfterSeconds: 12 });
    expect((await notificationFor(lead.id))!.status).toBe("failed");
  });

  it("never stores or throws the bot token", async () => {
    const { lead } = await seed();
    vi.mocked(fetch).mockRejectedValueOnce(
      new Error(`connect ETIMEDOUT for https://api.telegram.org/bot${FAKE_BOT_TOKEN}/sendMessage`),
    );
    const error = (await notifyLeadOnTelegram(lead.id).catch((e: unknown) => e)) as Error;
    expect(error.message).not.toContain(FAKE_BOT_TOKEN);
    expect(error.message).toContain("[redacted]");
    const row = await notificationFor(lead.id);
    expect(row!.errorMessage).not.toContain(FAKE_BOT_TOKEN);
    expect(JSON.stringify(row)).not.toContain(FAKE_BOT_TOKEN);
  });

  it("takes over a stale in-progress claim but leaves a fresh one alone", async () => {
    const { org, lead } = await seed();
    const pending = await db.notification.create({
      data: { orgId: org.id, leadId: lead.id, channel: "telegram", status: "pending", attempts: 1 },
    });
    expect(await notifyLeadOnTelegram(lead.id)).toEqual({ outcome: "in_progress" });
    expect(fetch).not.toHaveBeenCalled();

    vi.mocked(fetch).mockResolvedValue(telegramOk({ message_id: 44 }));
    const later = new Date(pending.updatedAt.getTime() + STALE_PENDING_MS + 1_000);
    expect(await notifyLeadOnTelegram(lead.id, { now: later })).toEqual({ outcome: "sent", messageId: "44" });
    expect(await notificationFor(lead.id)).toMatchObject({ status: "sent", attempts: 2 });
  });

  it("does nothing when Telegram is off, and names the variable when half-configured", async () => {
    const { lead } = await seed();
    stubTelegramEnv("", "");
    expect(await notifyLeadOnTelegram(lead.id)).toEqual({ outcome: "not_configured", problem: null });

    stubTelegramEnv(FAKE_BOT_TOKEN, "");
    const result = await notifyLeadOnTelegram(lead.id);
    expect(result).toMatchObject({ outcome: "not_configured", problem: expect.stringMatching(/TELEGRAM_CHAT_ID/) });
    expect(JSON.stringify(result)).not.toContain(FAKE_BOT_TOKEN);

    expect(fetch).not.toHaveBeenCalled();
    expect(await db.notification.count()).toBe(0);
  });

  it("skips near-duplicate reposts and unknown leads", async () => {
    const { org, source, lead } = await seed();
    const group = await db.duplicateGroup.create({ data: { orgId: org.id, canonicalLeadId: lead.id, matchMethod: "near_text" } });
    const repost = await createLead(org.id, source.id, { dedupeGroupId: group.id });

    expect(await notifyLeadOnTelegram(repost.id)).toEqual({ outcome: "skipped_duplicate_lead" });
    expect(await notifyLeadOnTelegram("00000000-0000-4000-8000-000000000000")).toEqual({ outcome: "lead_not_found" });
    expect(await notifyLeadOnTelegram("not-a-uuid")).toEqual({ outcome: "lead_not_found" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps notification records inside the lead's organization", async () => {
    const { org, lead } = await seed();
    const other = await createOrg("Other Co");
    vi.mocked(fetch).mockResolvedValue(telegramOk({ message_id: 45 }));
    await notifyLeadOnTelegram(lead.id);

    expect(await forOrg(org.id).notification.count()).toBe(1);
    expect(await forOrg(other.id).notification.count()).toBe(0);
  });
});
