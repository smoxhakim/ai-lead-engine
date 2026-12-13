import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { sendDailyDigestForOrg, sendDailyDigests, type EmailSender } from "@/lib/digest/send";
import { ConfigError } from "@/lib/env";
import { createLead, createOrg, createSource, resetDatabase } from "../helpers/db";
import { session } from "../helpers/sessionMock";

vi.mock("@/lib/auth/session", () => import("../helpers/sessionMock"));
const { POST: sendNow } = await import("@/app/api/digests/send-now/route");

// Every test in this file runs on a fixed clock pinned to NOW (see beforeEach), so
// code that reads the real time — e.g. the send-now route, which passes no `now` —
// sees the same moment as the seeded lead dates, whatever day the suite runs.
const NOW = new Date("2026-11-23T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000);

function stubSender() {
  return vi.fn<EmailSender>(async () => ({ id: `email_${Math.random().toString(36).slice(2)}` }));
}

async function seed() {
  const org = await createOrg("Acme Hauling");
  const other = await createOrg("Other Co");
  await db.user.create({ data: { orgId: org.id, email: "owner@acme.test", role: "owner" } });
  await db.user.create({ data: { orgId: org.id, email: "optout@acme.test", role: "member", notificationPrefs: { daily_digest: false } } });
  await db.user.create({ data: { orgId: other.id, email: "owner@other.test", role: "owner" } });
  const source = await createSource(org.id, { name: "SAMPLE source", config: { site: "boston", category: "hss", sampleData: true } });
  const otherSource = await createSource(other.id);

  const fresh1 = await createLead(org.id, source.id, { createdAt: hoursAgo(2), aiConfidenceScore: 0.7 });
  const fresh2 = await createLead(org.id, source.id, { createdAt: hoursAgo(5), aiConfidenceScore: 0.95 });
  const group = await db.duplicateGroup.create({ data: { orgId: org.id, canonicalLeadId: fresh1.id, matchMethod: "near_text" } });
  await createLead(org.id, source.id, { createdAt: hoursAgo(1), dedupeGroupId: group.id });
  await createLead(org.id, source.id, { createdAt: hoursAgo(3), status: "not_relevant" });
  await createLead(org.id, source.id, { createdAt: hoursAgo(30) }); // before the 24h window
  await createLead(other.id, otherSource.id, { createdAt: hoursAgo(1) });
  return { org, other, source, fresh1, fresh2 };
}

describe("daily digest (sample data, stubbed email sender)", () => {
  beforeEach(async () => {
    await resetDatabase();
    session.orgId = null;
    session.role = "owner";
    // Fake only Date: timers stay real so Prisma/pg I/O is unaffected.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  afterAll(() => db.$disconnect());

  it("runs on the fixed clock, so the result does not depend on the real date", () => {
    expect(new Date()).toEqual(NOW);
    expect(Date.now()).toBe(NOW.getTime());
  });

  it("emails each opted-in member the org's new canonical leads and records it", async () => {
    const s = await seed();
    const send = stubSender();

    const results = await sendDailyDigestForOrg(s.org.id, { sendEmail: send, now: NOW });

    expect(results).toEqual([
      { recipient: "owner@acme.test", outcome: "sent", leadCount: 2, emailId: expect.any(String) },
      { recipient: "optout@acme.test", outcome: "skipped_opted_out" },
    ]);
    expect(send).toHaveBeenCalledTimes(1);
    const email = send.mock.calls[0]![0];
    expect(email.to).toBe("owner@acme.test");
    expect(email.subject).toBe("2 new leads — Nov 23 (includes 2 SAMPLE)");

    const [record] = await db.digestEmail.findMany();
    expect(record).toMatchObject({ orgId: s.org.id, type: "daily", recipient: "owner@acme.test", sentAt: NOW });
    expect(record!.leadIds).toEqual([s.fresh2.id, s.fresh1.id]); // highest confidence first
  });

  it("does not resend within 20h, and the next digest only covers leads since the last one", async () => {
    const s = await seed();
    const send = stubSender();
    await sendDailyDigestForOrg(s.org.id, { sendEmail: send, now: NOW });

    const soon = await sendDailyDigestForOrg(s.org.id, { sendEmail: send, now: new Date(NOW.getTime() + 3600_000) });
    expect(soon[0]).toEqual({ recipient: "owner@acme.test", outcome: "skipped_recently_sent" });

    const tomorrow = new Date(NOW.getTime() + 24 * 3600_000);
    const newer = await createLead(s.org.id, s.source.id, { createdAt: new Date(NOW.getTime() + 6 * 3600_000) });
    const next = await sendDailyDigestForOrg(s.org.id, { sendEmail: send, now: tomorrow });
    expect(next[0]).toMatchObject({ outcome: "sent", leadCount: 1 });
    expect((await db.digestEmail.findFirst({ orderBy: { sentAt: "desc" } }))!.leadIds).toEqual([newer.id]);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("sends nothing when there are no new leads, and never needs email config in that case", async () => {
    const org = await createOrg("Quiet Co");
    await db.user.create({ data: { orgId: org.id, email: "q@quiet.test", role: "owner" } });
    vi.stubEnv("RESEND_API_KEY", "");
    const results = await sendDailyDigestForOrg(org.id, { now: NOW });
    expect(results).toEqual([{ recipient: "q@quiet.test", outcome: "skipped_no_new_leads" }]);
    expect(await db.digestEmail.count()).toBe(0);
  });

  it("fails clearly without Resend config and records nothing, with no network access", async () => {
    const s = await seed();
    vi.stubEnv("RESEND_API_KEY", "");
    await expect(sendDailyDigestForOrg(s.org.id, { now: NOW })).rejects.toBeInstanceOf(ConfigError);
    expect(await db.digestEmail.count()).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("covers every organization, each with only its own leads", async () => {
    const s = await seed();
    const send = stubSender();
    const all = await sendDailyDigests({ sendEmail: send, now: NOW });
    expect(all.find((r) => r.orgId === s.other.id)!.results).toEqual([
      { recipient: "owner@other.test", outcome: "sent", leadCount: 1, emailId: expect.any(String) },
    ]);
    const otherRecord = await db.digestEmail.findFirstOrThrow({ where: { orgId: s.other.id } });
    const otherLeadIds = (await db.lead.findMany({ where: { orgId: s.other.id } })).map((l) => l.id);
    expect(otherRecord.leadIds).toEqual(otherLeadIds);
  });

  it("send-now route is admin-only and reports missing email config", async () => {
    const s = await seed();
    session.orgId = s.org.id;
    session.role = "member";
    expect((await sendNow()).status).toBe(403);
    session.role = "admin";
    vi.stubEnv("RESEND_API_KEY", "");
    const res = await sendNow();
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/RESEND_API_KEY/);
  });
});
