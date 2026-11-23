import type { ScraperRunStatus, SourceConfig } from "@prisma/client";
import { db } from "@/lib/db";
import { forOrg, type OrgDb } from "@/lib/tenant";
import { isLiveAccessApproved, LIVE_ACCESS_FLAGS, SourceAccessDisabledError } from "@/lib/sources/access";
import { getSourceAdapter, isSampleSource } from "@/lib/sources/registry";
import { ingestItems } from "./ingest";

export type SkipReason =
  | "source_disabled"
  | "sample_data_source"
  | "unsupported_source_type"
  | "live_access_not_approved";

export type Eligibility = { eligible: true } | { eligible: false; reason: SkipReason; message: string };

/**
 * Decides — without any network I/O — whether a source may be fetched right now.
 * Used both when enqueueing runs and again inside the run (defense in depth).
 */
export function evaluateSourceEligibility(source: Pick<SourceConfig, "type" | "enabled" | "config">): Eligibility {
  if (!source.enabled) {
    return { eligible: false, reason: "source_disabled", message: "Skipped: source is disabled" };
  }
  if (isSampleSource(source.config)) {
    return {
      eligible: false,
      reason: "sample_data_source",
      message: "Skipped: sample-data source (fixtures only, never fetched)",
    };
  }
  if (!getSourceAdapter(source.type)) {
    return {
      eligible: false,
      reason: "unsupported_source_type",
      message: `Skipped: source type "${source.type}" is not implemented in Phase 1`,
    };
  }
  if (!isLiveAccessApproved(source.type)) {
    const flag = (LIVE_ACCESS_FLAGS as Partial<Record<string, string>>)[source.type];
    return {
      eligible: false,
      reason: "live_access_not_approved",
      message: `Skipped: live ${source.type} access not approved (${flag} is not "true")`,
    };
  }
  return { eligible: true };
}

export interface RunSummary {
  runId: string;
  sourceId: string;
  orgId: string;
  status: ScraperRunStatus;
  itemsFound: number;
  itemsNew: number;
  newRawItemIds: string[];
  message: string | null;
}

export async function recordSkippedRun(
  orgDb: OrgDb,
  source: Pick<SourceConfig, "id" | "orgId">,
  message: string,
): Promise<RunSummary> {
  const now = new Date();
  const run = await orgDb.scraperRun.create({
    data: {
      orgId: source.orgId,
      sourceId: source.id,
      status: "skipped",
      startedAt: now,
      finishedAt: now,
      errorMessage: message,
    },
  });
  return {
    runId: run.id,
    sourceId: source.id,
    orgId: source.orgId,
    status: "skipped",
    itemsFound: 0,
    itemsNew: 0,
    newRawItemIds: [],
    message,
  };
}

/**
 * The per-source scraper task body (ARCHITECTURE.md `runSourceScraper(sourceId)`):
 * guard → fetch → write RawDiscoveryItems → record ScraperRun.
 * Runs as a system job, so it resolves the owning org from the source row and
 * does all writes through that org's scoped client.
 */
export async function runSourceScraper(sourceId: string): Promise<RunSummary> {
  const source = await db.sourceConfig.findUnique({ where: { id: sourceId } });
  if (!source) throw new Error(`Source ${sourceId} not found`);
  const orgDb = forOrg(source.orgId);

  const eligibility = evaluateSourceEligibility(source);
  if (!eligibility.eligible) return recordSkippedRun(orgDb, source, eligibility.message);

  const adapter = getSourceAdapter(source.type)!;
  const run = await orgDb.scraperRun.create({ data: { orgId: source.orgId, sourceId: source.id } });
  const finish = async (status: ScraperRunStatus, fields: { itemsFound?: number; itemsNew?: number; message?: string | null }) => {
    await orgDb.scraperRun.update({
      where: { id: run.id },
      data: {
        status,
        finishedAt: new Date(),
        itemsFound: fields.itemsFound ?? 0,
        itemsNew: fields.itemsNew ?? 0,
        errorMessage: fields.message ?? null,
      },
    });
  };
  const summary = (status: ScraperRunStatus, extra: Partial<RunSummary> = {}): RunSummary => ({
    runId: run.id,
    sourceId: source.id,
    orgId: source.orgId,
    status,
    itemsFound: 0,
    itemsNew: 0,
    newRawItemIds: [],
    message: null,
    ...extra,
  });

  const config = adapter.configSchema.safeParse(source.config);
  if (!config.success) {
    const message = `Invalid source config: ${config.error.issues.map((i) => `${i.path.join(".") || "config"} ${i.message}`).join("; ")}`;
    await finish("failed", { message });
    return summary("failed", { message });
  }

  try {
    const result = await adapter.fetchItems(config.data);
    const ingested = await ingestItems(orgDb, { orgId: source.orgId, sourceId: source.id, runId: run.id }, result.items);
    const status: ScraperRunStatus = result.partial ? "partial" : "success";
    const message = result.warnings.length ? result.warnings.join(" | ").slice(0, 2000) : null;
    await finish(status, { itemsFound: ingested.itemsFound, itemsNew: ingested.newRawItemIds.length, message });
    await orgDb.sourceConfig.update({ where: { id: source.id }, data: { lastRunAt: new Date() } });
    return summary(status, {
      itemsFound: ingested.itemsFound,
      itemsNew: ingested.newRawItemIds.length,
      newRawItemIds: ingested.newRawItemIds,
      message,
    });
  } catch (error) {
    if (error instanceof SourceAccessDisabledError) {
      // Approval was revoked between the eligibility check and the request.
      await finish("skipped", { message: `Skipped: ${error.message}` });
      return summary("skipped", { message: error.message });
    }
    const message = (error as Error).message.slice(0, 2000);
    await finish("failed", { message });
    return summary("failed", { message });
  }
}
