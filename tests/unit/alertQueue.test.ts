import { beforeEach, describe, expect, it, vi } from "vitest";
import { FAKE_BOT_TOKEN, stubTelegramEnv } from "../helpers/telegram";

// Trigger.dev SDK mocked: task()/queue() return their definitions so `run` can be called directly.
const trigger = vi.hoisted(() => vi.fn());
const logger = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn() }));
vi.mock("@trigger.dev/sdk", () => ({
  tasks: { trigger },
  idempotencyKeys: { create: async (key: string) => `idem:${key}` },
  logger,
  queue: (options: unknown) => options,
  task: (definition: unknown) => definition,
  schedules: { task: (definition: unknown) => definition },
}));
const classifyRawItem = vi.hoisted(() => vi.fn());
vi.mock("@/lib/discovery/classifyRawItem", () => ({ classifyRawItem }));
vi.mock("@/lib/discovery/plan", () => ({ planDiscoveryForAllOrgs: vi.fn() }));
vi.mock("@/lib/discovery/runSource", () => ({ runSourceScraper: vi.fn() }));

const { queueLeadTelegramAlert } = await import("@/lib/alerts/queue");
const { classifyRawItemTask } = await import("../../trigger/discoveryTasks");
const runClassifyTask = (rawItemId: string) =>
  (classifyRawItemTask as unknown as { run: (p: { rawItemId: string }) => Promise<{ outcome: string }> }).run({ rawItemId });

const LEAD_ID = "6f1c2d4e-8a9b-4c3d-9e2f-1a2b3c4d5e6f";
const leadCreated = {
  outcome: "lead_created",
  leadId: LEAD_ID,
  cached: false,
  classification: { service_summary: "Needs a couch hauled away", confidence: 0.9 },
};

beforeEach(() => {
  trigger.mockReset();
  classifyRawItem.mockReset();
  logger.warn.mockReset();
});

describe("queueLeadTelegramAlert (Trigger.dev SDK mocked)", () => {
  it("does nothing when Telegram is not configured", async () => {
    stubTelegramEnv("", "");
    expect(await queueLeadTelegramAlert({ leadId: LEAD_ID, summary: null })).toEqual({ queued: false, reason: "not_configured" });
    expect(trigger).not.toHaveBeenCalled();
  });

  it("reports a half-configured setup without leaking the token", async () => {
    stubTelegramEnv(FAKE_BOT_TOKEN, "");
    const result = await queueLeadTelegramAlert({ leadId: LEAD_ID, summary: null });
    expect(result).toMatchObject({ queued: false, reason: "misconfigured", detail: expect.stringMatching(/TELEGRAM_CHAT_ID/) });
    expect(JSON.stringify(result)).not.toContain(FAKE_BOT_TOKEN);
    expect(trigger).not.toHaveBeenCalled();
  });

  it("queues one alert task per lead (global idempotency key)", async () => {
    stubTelegramEnv();
    trigger.mockResolvedValue({ id: "run_1" });
    expect(await queueLeadTelegramAlert({ leadId: LEAD_ID, summary: "S" })).toEqual({ queued: true });
    expect(trigger).toHaveBeenCalledWith(
      "alerts.notify-lead-telegram",
      { leadId: LEAD_ID, summary: "S" },
      { idempotencyKey: `idem:telegram-lead:${LEAD_ID}`, tags: [`lead_${LEAD_ID}`] },
    );
  });

  it("never throws when queueing fails", async () => {
    stubTelegramEnv();
    trigger.mockRejectedValue(new Error("Trigger.dev unavailable"));
    expect(await queueLeadTelegramAlert({ leadId: LEAD_ID, summary: null })).toEqual({
      queued: false,
      reason: "queue_failed",
      detail: "Trigger.dev unavailable",
    });
  });
});

describe("discovery.classify-raw-item task → Telegram alert", () => {
  it("queues an alert with the AI summary when a lead is created", async () => {
    stubTelegramEnv();
    classifyRawItem.mockResolvedValue(leadCreated);
    trigger.mockResolvedValue({ id: "run_1" });
    expect(await runClassifyTask("raw-1")).toEqual({ outcome: "lead_created" });
    expect(trigger).toHaveBeenCalledWith(
      "alerts.notify-lead-telegram",
      { leadId: LEAD_ID, summary: "Needs a couch hauled away" },
      expect.anything(),
    );
  });

  it("still succeeds when the alert cannot be queued (Telegram/Trigger down)", async () => {
    stubTelegramEnv();
    classifyRawItem.mockResolvedValue(leadCreated);
    trigger.mockRejectedValue(new Error("connect ECONNREFUSED"));
    expect(await runClassifyTask("raw-1")).toEqual({ outcome: "lead_created" });
    expect(logger.warn).toHaveBeenCalledWith(
      "Telegram alert not queued",
      expect.objectContaining({ leadId: LEAD_ID, reason: "queue_failed" }),
    );
  });

  it("queues nothing when Telegram is off or no lead was created", async () => {
    stubTelegramEnv("", "");
    classifyRawItem.mockResolvedValue(leadCreated);
    expect(await runClassifyTask("raw-1")).toEqual({ outcome: "lead_created" });

    stubTelegramEnv();
    classifyRawItem.mockResolvedValue({ outcome: "not_a_lead", cached: false, classification: {} });
    expect(await runClassifyTask("raw-2")).toEqual({ outcome: "not_a_lead" });
    classifyRawItem.mockResolvedValue({ outcome: "duplicate_near_text", leadId: LEAD_ID, canonicalLeadId: "c" });
    expect(await runClassifyTask("raw-3")).toEqual({ outcome: "duplicate_near_text" });

    expect(trigger).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
