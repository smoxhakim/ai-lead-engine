import { db } from "@/lib/db";
import { forOrg, type OrgDb } from "@/lib/tenant";
import { evaluateSourceEligibility, recordSkippedRun, type SkipReason } from "./runSource";

export interface SkippedSource {
  sourceId: string;
  sourceName: string;
  reason: SkipReason;
  message: string;
  runId: string;
}

export interface DiscoveryPlan {
  /** Sources allowed to make live requests right now. */
  eligible: Array<{ orgId: string; sourceId: string; sourceName: string }>;
  /** Sources refused before any network access; each got a `skipped` ScraperRun. */
  skipped: SkippedSource[];
}

export class SourceNotFoundError extends Error {
  constructor() {
    super("Source not found");
    this.name = "SourceNotFoundError";
  }
}

/**
 * Decides which of an org's sources a discovery run may fetch. Used by both the
 * manual "Run discovery now" action and the daily schedule, so neither path can
 * enqueue a disabled, unapproved, sample-data or unsupported source. Skips are
 * recorded as ScraperRuns with status `skipped` and the reason.
 */
export async function planDiscovery(orgDb: OrgDb, options: { sourceId?: string } = {}): Promise<DiscoveryPlan> {
  const sources = await orgDb.sourceConfig.findMany({
    where: options.sourceId ? { id: options.sourceId } : {},
    orderBy: { createdAt: "asc" },
  });
  if (options.sourceId && sources.length === 0) throw new SourceNotFoundError();

  const plan: DiscoveryPlan = { eligible: [], skipped: [] };
  for (const source of sources) {
    const eligibility = evaluateSourceEligibility(source);
    if (eligibility.eligible) {
      plan.eligible.push({ orgId: source.orgId, sourceId: source.id, sourceName: source.name });
    } else {
      const run = await recordSkippedRun(orgDb, source, eligibility.message);
      plan.skipped.push({
        sourceId: source.id,
        sourceName: source.name,
        reason: eligibility.reason,
        message: eligibility.message,
        runId: run.runId,
      });
    }
  }
  return plan;
}

/** System-level plan across every organization (daily schedule). */
export async function planDiscoveryForAllOrgs(): Promise<DiscoveryPlan> {
  const orgs = await db.organization.findMany({ select: { id: true } });
  const combined: DiscoveryPlan = { eligible: [], skipped: [] };
  for (const org of orgs) {
    const plan = await planDiscovery(forOrg(org.id));
    combined.eligible.push(...plan.eligible);
    combined.skipped.push(...plan.skipped);
  }
  return combined;
}
