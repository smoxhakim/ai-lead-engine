import { Resend } from "resend";
import { db } from "@/lib/db";
import { getAppUrl, getResendEnv } from "@/lib/env";
import { forOrg } from "@/lib/tenant";
import { renderDailyDigest, type DigestLead } from "./render";

export interface OutgoingEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export type EmailSender = (email: OutgoingEmail) => Promise<{ id: string }>;

/** Default sender: Resend (ARCHITECTURE.md). Throws ConfigError when not configured. */
export function createResendSender(): EmailSender {
  const env = getResendEnv();
  const resend = new Resend(env.RESEND_API_KEY);
  return async (email) => {
    const { data, error } = await resend.emails.send({ from: env.RESEND_FROM_EMAIL, ...email });
    if (error || !data) throw new Error(`Resend rejected the digest: ${error?.message ?? "no response"}`);
    return { id: data.id };
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** A recipient gets at most one daily digest per this window (protects against double schedules). */
export const RESEND_GUARD_MS = 20 * 60 * 60 * 1000;
/** Never look back further than this, even if the last digest is older. */
const MAX_WINDOW_MS = 7 * DAY_MS;
const MAX_LEADS = 100;

export type RecipientResult =
  | { recipient: string; outcome: "sent"; leadCount: number; emailId: string }
  | { recipient: string; outcome: "skipped_recently_sent" | "skipped_no_new_leads" | "skipped_opted_out" };

function wantsDailyDigest(prefs: unknown): boolean {
  return !(typeof prefs === "object" && prefs !== null && (prefs as { daily_digest?: unknown }).daily_digest === false);
}

/**
 * Sends the daily digest of new leads to each org member (unless they opted out
 * via notification_prefs.daily_digest = false). The window starts at the
 * recipient's previous daily digest (or 24h ago). Leads included: canonical
 * (non-duplicate) leads discovered in the window, excluding ones already marked
 * not relevant / out of area. Each sent email is recorded in DigestEmail.
 */
export async function sendDailyDigestForOrg(
  orgId: string,
  options: { sendEmail?: EmailSender; now?: Date; force?: boolean } = {},
): Promise<RecipientResult[]> {
  const orgDb = forOrg(orgId);
  const now = options.now ?? new Date();
  const org = await orgDb.organization.findUniqueOrThrow({ where: { id: orgId }, select: { name: true } });
  const users = await orgDb.user.findMany({ select: { email: true, notificationPrefs: true }, orderBy: { createdAt: "asc" } });
  let sendEmail = options.sendEmail;

  const results: RecipientResult[] = [];
  for (const user of users) {
    if (!wantsDailyDigest(user.notificationPrefs)) {
      results.push({ recipient: user.email, outcome: "skipped_opted_out" });
      continue;
    }
    const last = await orgDb.digestEmail.findFirst({
      where: { type: "daily", recipient: user.email },
      orderBy: { sentAt: "desc" },
      select: { sentAt: true },
    });
    if (!options.force && last && now.getTime() - last.sentAt.getTime() < RESEND_GUARD_MS) {
      results.push({ recipient: user.email, outcome: "skipped_recently_sent" });
      continue;
    }

    const since = new Date(Math.max(last?.sentAt.getTime() ?? now.getTime() - DAY_MS, now.getTime() - MAX_WINDOW_MS));
    const leads: DigestLead[] = await orgDb.lead.findMany({
      where: {
        dedupeGroupId: null,
        createdAt: { gt: since, lte: now },
        status: { notIn: ["not_relevant", "out_of_area"] },
      },
      orderBy: [{ aiConfidenceScore: "desc" }, { discoveredAt: "desc" }],
      take: MAX_LEADS,
      select: {
        id: true,
        sourceUrl: true,
        rawTextSnippet: true,
        intentCategory: true,
        propertyType: true,
        locationText: true,
        aiConfidenceScore: true,
        discoveredAt: true,
        source: { select: { name: true, type: true } },
      },
    });
    if (leads.length === 0) {
      results.push({ recipient: user.email, outcome: "skipped_no_new_leads" });
      continue;
    }

    sendEmail ??= createResendSender();
    const email = renderDailyDigest({ orgName: org.name, leads, dashboardUrl: getAppUrl(), date: now });
    const { id } = await sendEmail({ to: user.email, ...email });
    await orgDb.digestEmail.create({
      data: { orgId, type: "daily", recipient: user.email, leadIds: leads.map((l) => l.id), sentAt: now },
    });
    results.push({ recipient: user.email, outcome: "sent", leadCount: leads.length, emailId: id });
  }
  return results;
}

/** Scheduled entry point: every organization. */
export async function sendDailyDigests(options: { sendEmail?: EmailSender; now?: Date } = {}) {
  const orgs = await db.organization.findMany({ select: { id: true } });
  const results: Array<{ orgId: string; results: RecipientResult[] }> = [];
  for (const org of orgs) results.push({ orgId: org.id, results: await sendDailyDigestForOrg(org.id, options) });
  return results;
}
