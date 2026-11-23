import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { runSourceScraper } from "@/lib/discovery/runSource";
import { createOrg, createSource, resetDatabase } from "../helpers/db";
import { fixtureResponse, readFixture } from "../helpers/fixtures";

async function runsFor(sourceId: string) {
  return db.scraperRun.findMany({ where: { sourceId }, orderBy: { startedAt: "asc" } });
}

describe("runSourceScraper — disabled sources never touch the network", () => {
  beforeEach(resetDatabase);
  afterAll(() => db.$disconnect());

  it("skips an enabled Craigslist source when live access is not approved, and records why", async () => {
    const org = await createOrg("org");
    const source = await createSource(org.id);

    const summary = await runSourceScraper(source.id);

    expect(summary).toMatchObject({ status: "skipped", itemsFound: 0, itemsNew: 0 });
    expect(summary.message).toContain("CRAIGSLIST_LIVE_ACCESS_APPROVED");
    expect(fetch).not.toHaveBeenCalled();
    const [run] = await runsFor(source.id);
    expect(run).toMatchObject({ status: "skipped", orgId: org.id });
    expect(run!.finishedAt).not.toBeNull();
    expect(await db.rawDiscoveryItem.count()).toBe(0);
    expect((await db.sourceConfig.findUniqueOrThrow({ where: { id: source.id } })).lastRunAt).toBeNull();
  });

  it("skips disabled, sample-data and unsupported sources even when approval flags are on", async () => {
    vi.stubEnv("CRAIGSLIST_LIVE_ACCESS_APPROVED", "true");
    const org = await createOrg("org");
    const disabled = await createSource(org.id, { enabled: false });
    const sample = await createSource(org.id, {
      config: { site: "boston", category: "hss", sampleData: true },
    });
    const facebook = await createSource(org.id, { type: "facebook_group", config: {} });

    expect((await runSourceScraper(disabled.id)).message).toMatch(/source is disabled/);
    expect((await runSourceScraper(sample.id)).message).toMatch(/sample-data source/);
    expect((await runSourceScraper(facebook.id)).message).toMatch(/not implemented in Phase 1/);
    expect(fetch).not.toHaveBeenCalled();
    expect(await db.scraperRun.count({ where: { status: "skipped" } })).toBe(3);
  });

  it("fails an approved source with invalid config before any request", async () => {
    vi.stubEnv("CRAIGSLIST_LIVE_ACCESS_APPROVED", "true");
    const org = await createOrg("org");
    const source = await createSource(org.id, { config: { site: "boston" } });
    const summary = await runSourceScraper(source.id);
    expect(summary.status).toBe("failed");
    expect(summary.message).toMatch(/Invalid source config: category/);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("runSourceScraper — approved path with stubbed responses (no live requests)", () => {
  beforeEach(async () => {
    await resetDatabase();
    vi.stubEnv("CRAIGSLIST_LIVE_ACCESS_APPROVED", "true");
  });

  it("writes RawDiscoveryItems once and ignores exact re-scrapes", async () => {
    vi.mocked(fetch).mockImplementation(async () => fixtureResponse(readFixture("craigslist/search.rss.xml")));
    const org = await createOrg("org");
    const source = await createSource(org.id);

    const first = await runSourceScraper(source.id);
    expect(first).toMatchObject({ status: "success", itemsFound: 3, itemsNew: 3 });
    expect(first.newRawItemIds).toHaveLength(3);

    const second = await runSourceScraper(source.id);
    expect(second).toMatchObject({ status: "success", itemsFound: 3, itemsNew: 0, newRawItemIds: [] });

    const items = await db.rawDiscoveryItem.findMany({ orderBy: { externalId: "asc" } });
    expect(items).toHaveLength(3);
    expect(items.every((i) => i.orgId === org.id && i.runId === first.runId && !i.processed)).toBe(true);
    const garage = items.find((i) => i.externalId.includes("quincy-garage-cleanout"));
    expect(garage?.rawText).toMatch(/^Garage cleanout - looking for quotes\n\nClearing out my late father's garage/);
    expect((await db.sourceConfig.findUniqueOrThrow({ where: { id: source.id } })).lastRunAt).not.toBeNull();
  });

  it("records a failed run when the platform refuses (HTTP 403), without retrying", async () => {
    vi.mocked(fetch).mockResolvedValue(fixtureResponse("blocked", { status: 403 }));
    const org = await createOrg("org");
    const source = await createSource(org.id);
    const summary = await runSourceScraper(source.id);
    expect(summary.status).toBe("failed");
    expect(summary.message).toMatch(/HTTP 403 .* not retrying/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("runSourceScraper — Reddit guard", () => {
  beforeEach(resetDatabase);

  it("skips an enabled Reddit source without approval, even with credentials present", async () => {
    vi.stubEnv("REDDIT_CLIENT_ID", "id");
    vi.stubEnv("REDDIT_CLIENT_SECRET", "secret");
    vi.stubEnv("REDDIT_USER_AGENT", "server:ai-lead-engine:v0.1.0 (by /u/test_account)");
    const org = await createOrg("org");
    const source = await createSource(org.id, { type: "reddit", config: { subreddit: "sampletown" } });

    const summary = await runSourceScraper(source.id);

    expect(summary.status).toBe("skipped");
    expect(summary.message).toContain("REDDIT_LIVE_ACCESS_APPROVED");
    expect(fetch).not.toHaveBeenCalled();
  });
});
