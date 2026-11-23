import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SourceType } from "@prisma/client";
import type { LlmClassifier } from "@/lib/classification/openai";
import { db } from "@/lib/db";
import { classifyRawItem, type ClassifyRawItemResult } from "@/lib/discovery/classifyRawItem";
import { ingestItems } from "@/lib/discovery/ingest";
import {
  buildCraigslistSearchUrl,
  craigslistConfigSchema,
  parseCraigslistPosting,
  parseCraigslistRss,
  parseCraigslistSearchHtml,
} from "@/lib/sources/craigslist";
import { parseRedditListing } from "@/lib/sources/reddit";
import { rawTextFor, type DiscoveredItem } from "@/lib/sources/types";
import { forOrg } from "@/lib/tenant";

/**
 * SAMPLE DATA ONLY. Loads the hand-written fixtures in /fixtures through the real
 * parsers → ingestion → dedupe → classification pipeline, so Tasks 4–8 can be
 * exercised without live Craigslist/Reddit access. Everything it creates is labeled:
 *   - sources are named "SAMPLE DATA …", disabled, and flagged `sampleData: true`
 *     (never fetched — see evaluateSourceEligibility)
 *   - item URLs use the `sample://` scheme, which the dashboard and digest label
 */

const FIXTURES_DIR = join(process.cwd(), "fixtures");
const readFixture = (path: string) => readFileSync(join(FIXTURES_DIR, path), "utf8");

export const SAMPLE_SOURCES: Record<"craigslist" | "reddit", { name: string; config: object }> = {
  craigslist: {
    name: "SAMPLE DATA — Craigslist fixtures (not real posts)",
    config: { site: "boston", category: "hss", sampleData: true },
  },
  reddit: {
    name: "SAMPLE DATA — Reddit fixtures (not real posts)",
    config: { subreddit: "sampletown", sampleData: true },
  },
};

function toSampleUrl(type: "craigslist" | "reddit", url: string): string {
  return `sample://${type}/${new URL(url).pathname.replace(/^\//, "")}`;
}

export function buildSampleItems(): Record<"craigslist" | "reddit", DiscoveredItem[]> {
  const config = craigslistConfigSchema.parse(SAMPLE_SOURCES.craigslist.config);
  const rss = parseCraigslistRss(readFixture("craigslist/search.rss.xml"));
  const html = parseCraigslistSearchHtml(
    readFixture("craigslist/search.html"),
    buildCraigslistSearchUrl({ ...config, format: "html" }),
  );
  // posting.html is the detail page for the first static-search result.
  const posting = parseCraigslistPosting(readFixture("craigslist/posting.html"));
  if (html[0]) {
    html[0].body = posting.body;
    html[0].postedAt = posting.postedAt;
    html[0].locationHint = posting.locationHint ?? html[0].locationHint;
  }
  const reddit = parseRedditListing(JSON.parse(readFixture("reddit/search.json")));
  return {
    craigslist: [...rss, ...html].map((i) => ({ ...i, externalId: toSampleUrl("craigslist", i.externalId) })),
    reddit: reddit.map((i) => ({ ...i, externalId: toSampleUrl("reddit", i.externalId) })),
  };
}

const NO_LABEL = {
  is_lead: false,
  confidence: 0,
  poster_role: "other",
  intent_category: "other",
  property_type: "unknown",
  location_text: null,
  service_summary: "No hand-written label for this fixture",
};

/**
 * Classifier that returns the hand-written labels in fixtures/sample-classifications.json
 * for the given sample items. NOT AI — for exercising the dashboard without an OpenAI key.
 */
export function createFixtureClassifier(items: DiscoveredItem[]): LlmClassifier {
  const labels = (JSON.parse(readFixture("sample-classifications.json")) as { results: Record<string, unknown> }).results;
  const byText = new Map<string, unknown>();
  for (const item of items) {
    const label = labels[item.externalId];
    if (label) byText.set(rawTextFor(item), label);
  }
  return {
    modelVersion: "fixture|hand-written-labels",
    async classify(text) {
      return byText.get(text) ?? NO_LABEL;
    },
  };
}

export interface SampleLoadResult {
  itemsNew: number;
  outcomes: Record<string, number>;
}

export async function loadSampleData(
  orgId: string,
  options: { llm?: LlmClassifier; fixtureLabels?: boolean } = {},
): Promise<SampleLoadResult> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to load sample data with NODE_ENV=production");
  }
  const orgDb = forOrg(orgId);
  const items = buildSampleItems();

  const newRawItemIds: string[] = [];
  for (const type of ["craigslist", "reddit"] as const satisfies readonly SourceType[]) {
    const meta = SAMPLE_SOURCES[type];
    const source =
      (await orgDb.sourceConfig.findFirst({ where: { type, name: meta.name } })) ??
      (await orgDb.sourceConfig.create({
        data: { orgId, type, name: meta.name, config: meta.config, enabled: false },
      }));
    const run = await orgDb.scraperRun.create({
      data: {
        orgId,
        sourceId: source.id,
        status: "success",
        finishedAt: new Date(),
        errorMessage: "Sample fixtures loaded offline — no network requests were made",
      },
    });
    const ingested = await ingestItems(orgDb, { orgId, sourceId: source.id, runId: run.id }, items[type]);
    await orgDb.scraperRun.update({
      where: { id: run.id },
      data: { itemsFound: ingested.itemsFound, itemsNew: ingested.newRawItemIds.length },
    });
    newRawItemIds.push(...ingested.newRawItemIds);
  }

  const llm = options.fixtureLabels ? createFixtureClassifier([...items.craigslist, ...items.reddit]) : options.llm;
  const outcomes: Record<string, number> = {};
  for (const id of newRawItemIds) {
    const result: ClassifyRawItemResult = await classifyRawItem(id, llm ? { llm } : {});
    outcomes[result.outcome] = (outcomes[result.outcome] ?? 0) + 1;
  }
  return { itemsNew: newRawItemIds.length, outcomes };
}

export async function findDefaultOrgId(): Promise<string> {
  const orgs = await db.organization.findMany({ select: { id: true }, take: 2 });
  if (orgs.length !== 1) throw new Error(`Expected exactly one organization, found ${orgs.length} (run db:seed)`);
  return orgs[0]!.id;
}
