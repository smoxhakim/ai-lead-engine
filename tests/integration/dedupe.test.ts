import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ensureDefaultCategoryTemplate } from "@/lib/bootstrap";
import { db } from "@/lib/db";
import { classifyRawItem } from "@/lib/discovery/classifyRawItem";
import { createOrg, resetDatabase } from "../helpers/db";
import { item, leadClassification, sampleRawItems, stubLlm } from "../helpers/pipeline";

const GARAGE =
  "Clearing out my late father's garage in Quincy. Old tools, broken shelving, paint cans and a lawn mower. Probably a full pickup load or two.";

const llm = () =>
  stubLlm([["garage", leadClassification({ intent_category: "cleanout", location_text: "Quincy", confidence: 0.88 })]]);

describe("duplicate detection before lead creation (sample data)", () => {
  beforeEach(async () => {
    await resetDatabase();
    await ensureDefaultCategoryTemplate(db);
  });
  afterAll(() => db.$disconnect());

  it("never creates a second lead for the same URL, even from another source", async () => {
    const org = await createOrg("org");
    const a = await sampleRawItems(org.id, [item("same-url", "Garage cleanout", GARAGE)], "craigslist");
    const b = await sampleRawItems(org.id, [item("same-url", "Garage cleanout (2nd search)", GARAGE)], "craigslist");
    const stub = llm();

    expect((await classifyRawItem(a.rawItemIds[0]!, { llm: stub })).outcome).toBe("lead_created");
    expect(await classifyRawItem(b.rawItemIds[0]!, { llm: stub })).toEqual({ outcome: "duplicate_url" });
    expect(await db.lead.count()).toBe(1);
    expect(stub.classify).toHaveBeenCalledTimes(1);
    // the second raw item is kept as evidence and marked processed
    expect(await db.rawDiscoveryItem.count({ where: { processed: true } })).toBe(2);
  });

  it("groups near-identical reposts under the first lead without another LLM call", async () => {
    const org = await createOrg("org");
    const first = await sampleRawItems(org.id, [item("cl-1", "Garage cleanout - looking for quotes", GARAGE)], "craigslist");
    const repost = await sampleRawItems(org.id, [
      item("rd-1", "Garage cleanout -- looking for quotes!!", GARAGE.replace("lawn mower", "lawnmower")),
    ]);
    const third = await sampleRawItems(org.id, [item("rd-2", "GARAGE CLEANOUT - looking for quotes", GARAGE)]);
    const stub = llm();

    const canonical = await classifyRawItem(first.rawItemIds[0]!, { llm: stub });
    const dup1 = await classifyRawItem(repost.rawItemIds[0]!, { llm: stub });
    const dup2 = await classifyRawItem(third.rawItemIds[0]!, { llm: stub });

    expect(canonical.outcome).toBe("lead_created");
    const canonicalId = canonical.outcome === "lead_created" ? canonical.leadId : "";
    expect(dup1).toMatchObject({ outcome: "duplicate_near_text", canonicalLeadId: canonicalId });
    expect(dup2).toMatchObject({ outcome: "duplicate_near_text", canonicalLeadId: canonicalId });
    expect(stub.classify).toHaveBeenCalledTimes(1);

    const groups = await db.duplicateGroup.findMany({ include: { members: true } });
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ canonicalLeadId: canonicalId, matchMethod: "near_text", orgId: org.id });
    expect(groups[0]!.members).toHaveLength(2);
    // members keep their own evidence (URL + text) and reuse the canonical classification
    expect(groups[0]!.members.map((m) => m.sourceUrl).sort()).toEqual(["sample://test/rd-1", "sample://test/rd-2"]);
    expect(groups[0]!.members.every((m) => m.intentCategory === "cleanout" && m.locationText === "Quincy")).toBe(true);
    // the canonical lead itself is not a member
    expect((await db.lead.findUniqueOrThrow({ where: { id: canonicalId } })).dedupeGroupId).toBeNull();
  });

  it("does not match unrelated posts or posts in another organization", async () => {
    const orgA = await createOrg("a");
    const orgB = await createOrg("b");
    const a = await sampleRawItems(orgA.id, [item("a1", "Garage cleanout", GARAGE)]);
    const b = await sampleRawItems(orgB.id, [item("b1", "Garage cleanout", GARAGE)]);
    const other = await sampleRawItems(orgA.id, [
      item("a2", "Garage cleanout in Medford", "Need a garage cleanout in Medford, mostly old bikes and boxes, two car garage, flexible timing."),
    ]);
    const stub = llm();

    expect((await classifyRawItem(a.rawItemIds[0]!, { llm: stub })).outcome).toBe("lead_created");
    expect((await classifyRawItem(b.rawItemIds[0]!, { llm: stub })).outcome).toBe("lead_created");
    expect((await classifyRawItem(other.rawItemIds[0]!, { llm: stub })).outcome).toBe("lead_created");
    expect(await db.duplicateGroup.count()).toBe(0);
    // org B's identical text hit the classification cache rather than the LLM
    expect(stub.classify).toHaveBeenCalledTimes(2);
  });
});
