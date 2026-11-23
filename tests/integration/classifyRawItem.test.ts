import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ensureDefaultCategoryTemplate } from "@/lib/bootstrap";
import { db } from "@/lib/db";
import { classifyRawItem } from "@/lib/discovery/classifyRawItem";
import { parseRedditListing } from "@/lib/sources/reddit";
import { createOrg, resetDatabase } from "../helpers/db";
import { readFixture } from "../helpers/fixtures";
import { item, leadClassification, sampleRawItems, stubLlm } from "../helpers/pipeline";

const redditSample = () =>
  parseRedditListing(JSON.parse(readFixture("reddit/search.json"))).map((i) => ({
    ...i,
    externalId: i.externalId.replace("https://www.reddit.com/", "sample://reddit/"),
  }));

const llm = () =>
  stubLlm([
    ["old piano", leadClassification({ intent_category: "hauling", location_text: "Dorchester", confidence: 0.92 })],
    ["20 old desks", leadClassification({ intent_category: "furniture_removal", property_type: "commercial", location_text: "Woburn" })],
    ["general chat about junk", leadClassification({ poster_role: "general_discussion", confidence: 0.8 })],
  ]);

describe("classifyRawItem (sample data, stubbed LLM)", () => {
  beforeEach(async () => {
    await resetDatabase();
    await ensureDefaultCategoryTemplate(db);
  });
  afterAll(() => db.$disconnect());

  it("turns qualifying sample posts into leads with extracted fields and evidence", async () => {
    const org = await createOrg("org");
    const { source, rawItemIds } = await sampleRawItems(org.id, redditSample());
    const stub = llm();

    const results = [];
    for (const id of rawItemIds) results.push(await classifyRawItem(id, { llm: stub }));

    expect(results.map((r) => r.outcome)).toEqual(["lead_created", "lead_created", "prefilter_rejected"]);
    expect(stub.classify).toHaveBeenCalledTimes(2); // the pizza post never reached the LLM

    const leads = await db.lead.findMany({ orderBy: { aiConfidenceScore: "desc" } });
    expect(leads).toHaveLength(2);
    expect(leads[0]).toMatchObject({
      orgId: org.id,
      sourceId: source.id,
      rawItemId: rawItemIds[0],
      sourceUrl: "sample://reddit/r/sampletown/comments/sample01/anyone_know_someone_who_can_haul_away_an_old/",
      intentCategory: "hauling",
      propertyType: "residential",
      locationText: "Dorchester",
      aiConfidenceScore: 0.92,
      inServiceArea: false, // an extracted location is never treated as verified in Phase 1
      serviceAreaId: null,
      status: "new",
    });
    expect(leads[0]!.rawTextSnippet).toContain("Old upright piano");
    expect(leads[1]).toMatchObject({ propertyType: "commercial", locationText: "Woburn" });
    expect(await db.rawDiscoveryItem.count({ where: { processed: false } })).toBe(0);
  });

  it("discards general discussion even when the model says is_lead", async () => {
    const org = await createOrg("org");
    const { rawItemIds } = await sampleRawItems(org.id, [item("d1", "Junk talk", "general chat about junk removal prices in town")]);
    const result = await classifyRawItem(rawItemIds[0]!, { llm: llm() });
    expect(result.outcome).toBe("not_a_lead");
    expect(await db.lead.count()).toBe(0);
  });

  it("is idempotent and uses the cache for identical text in another source", async () => {
    const org = await createOrg("org");
    const text = ["Junk question", "general chat about junk removal prices in town"] as const;
    const a = await sampleRawItems(org.id, [item("c1", ...text)]);
    const b = await sampleRawItems(org.id, [item("c2", ...text)], "craigslist");
    const stub = llm();

    expect(await classifyRawItem(a.rawItemIds[0]!, { llm: stub })).toMatchObject({ outcome: "not_a_lead", cached: false });
    expect(await classifyRawItem(a.rawItemIds[0]!, { llm: stub })).toEqual({ outcome: "already_processed" });
    expect(await classifyRawItem(b.rawItemIds[0]!, { llm: stub })).toMatchObject({ outcome: "not_a_lead", cached: true });
    expect(stub.classify).toHaveBeenCalledTimes(1);
    expect(await db.classificationCache.count()).toBe(1);
  });

  it("re-classifies when the model/prompt version changes", async () => {
    const org = await createOrg("org");
    const a = await sampleRawItems(org.id, [item("v1", "Junk q", "general chat about junk removal prices")]);
    const b = await sampleRawItems(org.id, [item("v2", "Junk q", "general chat about junk removal prices")], "craigslist");
    await classifyRawItem(a.rawItemIds[0]!, { llm: stubLlm([], "model-a|v1") });
    const newer = stubLlm([], "model-b|v2");
    expect(await classifyRawItem(b.rawItemIds[0]!, { llm: newer })).toMatchObject({ cached: false });
    expect(newer.classify).toHaveBeenCalledTimes(1);
  });

  it("rejects invalid model output and leaves the item unprocessed for retry", async () => {
    const org = await createOrg("org");
    const { rawItemIds } = await sampleRawItems(org.id, [item("bad", "Need junk removal", "couch")]);
    const broken = { modelVersion: "broken|v1", classify: async () => ({ ...leadClassification(), confidence: 7 }) };
    await expect(classifyRawItem(rawItemIds[0]!, { llm: broken })).rejects.toThrow(/failed validation: confidence/);
    expect(await db.rawDiscoveryItem.count({ where: { processed: false } })).toBe(1);
    expect(await db.classificationCache.count()).toBe(0);
  });

  it("keeps each org's leads in that org", async () => {
    const orgA = await createOrg("a");
    const orgB = await createOrg("b");
    const a = await sampleRawItems(orgA.id, [item("t1", "Need an old piano hauled away", "old piano")]);
    const b = await sampleRawItems(orgB.id, [item("t2", "Office cleanout", "20 old desks need removal")]);
    await classifyRawItem(a.rawItemIds[0]!, { llm: llm() });
    await classifyRawItem(b.rawItemIds[0]!, { llm: llm() });
    expect(await db.lead.count({ where: { orgId: orgA.id } })).toBe(1);
    expect(await db.lead.count({ where: { orgId: orgB.id } })).toBe(1);
  });
});
