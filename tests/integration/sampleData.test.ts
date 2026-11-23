import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureDefaultCategoryTemplate } from "@/lib/bootstrap";
import { db } from "@/lib/db";
import { runSourceScraper } from "@/lib/discovery/runSource";
import { loadSampleData } from "@/lib/sampleData";
import { createOrg, resetDatabase } from "../helpers/db";

describe("sample data loader (fixtures only)", () => {
  beforeEach(async () => {
    await resetDatabase();
    await ensureDefaultCategoryTemplate(db);
  });
  afterAll(() => db.$disconnect());

  it("loads labeled sample items through the real pipeline, idempotently, with no network", async () => {
    const org = await createOrg("org");

    const first = await loadSampleData(org.id, { fixtureLabels: true });
    expect(first.itemsNew).toBe(8);
    expect(first.outcomes).toEqual({ lead_created: 5, prefilter_rejected: 3 });

    const sources = await db.sourceConfig.findMany({ orderBy: { type: "asc" } });
    expect(sources.map((s) => [s.type, s.enabled, (s.config as { sampleData?: boolean }).sampleData])).toEqual([
      ["craigslist", false, true],
      ["reddit", false, true],
    ]);
    expect(sources.every((s) => s.name.startsWith("SAMPLE DATA"))).toBe(true);

    const leads = await db.lead.findMany();
    expect(leads).toHaveLength(5);
    expect(leads.every((l) => l.sourceUrl.startsWith("sample://") && !l.inServiceArea)).toBe(true);
    expect(leads.find((l) => l.locationText === "Woburn")?.propertyType).toBe("commercial");

    const again = await loadSampleData(org.id, { fixtureLabels: true });
    expect(again).toEqual({ itemsNew: 0, outcomes: {} });
    expect(await db.sourceConfig.count()).toBe(2);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sample sources can never be scraped, even with approval flags on", async () => {
    vi.stubEnv("CRAIGSLIST_LIVE_ACCESS_APPROVED", "true");
    vi.stubEnv("REDDIT_LIVE_ACCESS_APPROVED", "true");
    const org = await createOrg("org");
    await loadSampleData(org.id, { fixtureLabels: true });
    for (const source of await db.sourceConfig.findMany()) {
      await db.sourceConfig.update({ where: { id: source.id }, data: { enabled: true } });
      expect((await runSourceScraper(source.id)).message).toMatch(/sample-data source/);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses to run in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const org = await createOrg("org");
    await expect(loadSampleData(org.id, { fixtureLabels: true })).rejects.toThrow(/production/);
  });
});
