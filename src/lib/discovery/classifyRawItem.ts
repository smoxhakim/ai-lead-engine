import { Prisma, type Lead, type RawDiscoveryItem } from "@prisma/client";
import { classifyPost } from "@/lib/classifyPost";
import type { LlmClassifier } from "@/lib/classification/openai";
import { findCategoryKeywords, runKeywordPrefilter } from "@/lib/classification/prefilter";
import { qualifiesAsLead, type Classification } from "@/lib/classification/schema";
import { db } from "@/lib/db";
import {
  findLeadBySourceUrl,
  findNearDuplicateLead,
  type NearDuplicateMatch,
  textFingerprint,
  toStoredFingerprint,
} from "@/lib/dedupe";
import { forOrg, type OrgDb, type OrgTx } from "@/lib/tenant";

export const SNIPPET_LENGTH = 2000;

export type ClassifyRawItemResult =
  | { outcome: "already_processed" }
  | { outcome: "prefilter_rejected"; reason: string }
  | { outcome: "duplicate_url" }
  | { outcome: "duplicate_near_text"; leadId: string; canonicalLeadId: string }
  | { outcome: "not_a_lead"; classification: Classification; cached: boolean }
  | { outcome: "lead_created"; leadId: string; classification: Classification; cached: boolean };

async function markProcessed(orgDb: OrgDb, rawItemId: string): Promise<boolean> {
  const { count } = await orgDb.rawDiscoveryItem.updateMany({
    where: { id: rawItemId, processed: false },
    data: { processed: true },
  });
  return count === 1;
}

type LeadFields = Pick<
  Lead,
  "aiConfidenceScore" | "intentCategory" | "propertyType" | "locationText"
>;

function fieldsFromClassification(c: Classification): LeadFields {
  return {
    aiConfidenceScore: c.confidence,
    intentCategory: c.intent_category,
    propertyType: c.property_type,
    locationText: c.location_text,
  };
}

export function leadDataFromRawItem(raw: RawDiscoveryItem, fields: LeadFields, fingerprint: bigint) {
  return {
    orgId: raw.orgId,
    rawItemId: raw.id,
    sourceId: raw.sourceId,
    sourceUrl: raw.externalId,
    rawTextSnippet: raw.rawText.slice(0, SNIPPET_LENGTH),
    evidenceSnapshotUrl: raw.evidenceSnapshotUrl,
    discoveredAt: raw.discoveredAt,
    postedAt: raw.postedAt,
    // Copied field by field (never spread) so a full Lead passed as `fields` can't leak its id/URL.
    aiConfidenceScore: fields.aiConfidenceScore,
    intentCategory: fields.intentCategory,
    propertyType: fields.propertyType,
    locationText: fields.locationText,
    // Phase 1 has no geocoding: an extracted location is never treated as verified
    // or in-service-area. Phase 2 resolves location_text -> ServiceArea.
    inServiceArea: false,
    serviceAreaId: null,
    textFingerprint: toStoredFingerprint(fingerprint),
  } satisfies Prisma.LeadUncheckedCreateInput;
}

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

/** Claims the raw item and runs `create` in one transaction; null if already processed. */
async function claimAndCreate<T>(
  orgDb: OrgDb,
  raw: RawDiscoveryItem,
  create: (tx: OrgTx) => Promise<T>,
): Promise<T | null> {
  return orgDb.$transaction(async (tx) => {
    const claimed = await tx.rawDiscoveryItem.updateMany({
      where: { id: raw.id, orgId: raw.orgId, processed: false },
      data: { processed: true },
    });
    if (claimed.count !== 1) return null;
    return create(tx);
  });
}

async function createNearDuplicateLead(
  orgDb: OrgDb,
  raw: RawDiscoveryItem,
  match: NearDuplicateMatch,
  fingerprint: bigint,
): Promise<ClassifyRawItemResult> {
  const canonical = await orgDb.lead.findUniqueOrThrow({ where: { id: match.canonicalLeadId } });
  const leadId = await claimAndCreate(orgDb, raw, async (tx) => {
    const group = await tx.duplicateGroup.upsert({
      where: { canonicalLeadId: canonical.id },
      create: { orgId: raw.orgId, canonicalLeadId: canonical.id, matchMethod: "near_text" },
      update: {},
      select: { id: true },
    });
    // The duplicate keeps its own source URL/text as evidence and reuses the canonical
    // lead's classification instead of paying for another LLM call.
    const lead = await tx.lead.create({
      data: {
        ...leadDataFromRawItem(
          raw,
          {
            aiConfidenceScore: canonical.aiConfidenceScore,
            intentCategory: canonical.intentCategory,
            propertyType: canonical.propertyType,
            locationText: canonical.locationText,
          },
          fingerprint,
        ),
        dedupeGroupId: group.id,
      },
      select: { id: true },
    });
    return lead.id;
  });
  if (!leadId) return { outcome: "already_processed" };
  return { outcome: "duplicate_near_text", leadId, canonicalLeadId: canonical.id };
}

/**
 * Pipeline step `classifyRawItem(rawItemId)`:
 * keyword pre-filter → duplicate checks (exact URL, near-identical text) →
 * classification cache → LLM → create Lead (or discard).
 * Idempotent: a processed item is never classified or turned into a lead twice.
 */
export async function classifyRawItem(
  rawItemId: string,
  deps: { llm?: LlmClassifier } = {},
): Promise<ClassifyRawItemResult> {
  const raw = await db.rawDiscoveryItem.findUnique({ where: { id: rawItemId } });
  if (!raw) throw new Error(`RawDiscoveryItem ${rawItemId} not found`);
  if (raw.processed) return { outcome: "already_processed" };
  const orgDb = forOrg(raw.orgId);

  const prefilter = runKeywordPrefilter(raw.rawText, await findCategoryKeywords(raw.orgId));
  if (!prefilter.passed) {
    await markProcessed(orgDb, raw.id);
    return { outcome: "prefilter_rejected", reason: prefilter.reason };
  }

  if (await findLeadBySourceUrl(orgDb, raw.externalId)) {
    await markProcessed(orgDb, raw.id);
    return { outcome: "duplicate_url" };
  }

  const fingerprint = textFingerprint(raw.rawText);
  const nearMatch = await findNearDuplicateLead(orgDb, fingerprint);
  try {
    if (nearMatch) return await createNearDuplicateLead(orgDb, raw, nearMatch, fingerprint.hash);

    const { result, cached } = await classifyPost(raw.rawText, deps);
    if (!qualifiesAsLead(result)) {
      await markProcessed(orgDb, raw.id);
      return { outcome: "not_a_lead", classification: result, cached };
    }

    const leadId = await claimAndCreate(orgDb, raw, async (tx) => {
      const lead = await tx.lead.create({
        data: leadDataFromRawItem(raw, fieldsFromClassification(result), fingerprint.hash),
        select: { id: true },
      });
      return lead.id;
    });
    if (!leadId) return { outcome: "already_processed" };
    return { outcome: "lead_created", leadId, classification: result, cached };
  } catch (error) {
    if (isUniqueViolation(error)) {
      // Another worker created a lead for this URL / raw item concurrently.
      await markProcessed(orgDb, raw.id);
      return { outcome: "duplicate_url" };
    }
    throw error;
  }
}
