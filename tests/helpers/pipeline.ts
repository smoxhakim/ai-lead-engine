import type { SourceType } from "@prisma/client";
import { vi } from "vitest";
import type { LlmClassifier } from "@/lib/classification/openai";
import type { Classification } from "@/lib/classification/schema";
import { db } from "@/lib/db";
import { ingestItems } from "@/lib/discovery/ingest";
import type { DiscoveredItem } from "@/lib/sources/types";
import { forOrg } from "@/lib/tenant";

/** A source + run marked as sample data, holding the given items as RawDiscoveryItems. */
export async function sampleRawItems(orgId: string, items: DiscoveredItem[], type: SourceType = "reddit") {
  const config = type === "reddit" ? { subreddit: "sampletown", sampleData: true } : { site: "boston", category: "hss", sampleData: true };
  const source = await db.sourceConfig.create({
    data: { orgId, type, name: `SAMPLE DATA — ${type}`, config, enabled: false },
  });
  const run = await db.scraperRun.create({ data: { orgId, sourceId: source.id, status: "success", finishedAt: new Date() } });
  const { newRawItemIds } = await ingestItems(forOrg(orgId), { orgId, sourceId: source.id, runId: run.id }, items);
  return { source, run, rawItemIds: newRawItemIds };
}

export function item(id: string, title: string, body = ""): DiscoveredItem {
  return { externalId: `sample://test/${id}`, title, body, author: null, postedAt: null, locationHint: null };
}

export const leadClassification = (overrides: Partial<Classification> = {}): Classification => ({
  is_lead: true,
  confidence: 0.9,
  poster_role: "seeking_service",
  intent_category: "furniture_removal",
  property_type: "residential",
  location_text: null,
  service_summary: "Remove old furniture",
  ...overrides,
});

/** Stub LLM: picks a classification by the first matching substring in the post text. */
export function stubLlm(rules: Array<[string, Classification]>, modelVersion = "stub-model|test") {
  const classify = vi.fn(async (text: string) => {
    const match = rules.find(([needle]) => text.includes(needle));
    return match ? match[1] : leadClassification({ is_lead: false, confidence: 0.05, poster_role: "other" });
  });
  return { modelVersion, classify } satisfies LlmClassifier;
}
