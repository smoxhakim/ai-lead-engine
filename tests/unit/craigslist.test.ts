import { describe, expect, it, vi } from "vitest";
import { SourceAccessDisabledError } from "@/lib/sources/access";
import {
  buildCraigslistSearchUrl,
  craigslistConfigSchema,
  fetchCraigslistItems,
  parseCraigslistPosting,
  parseCraigslistRss,
  parseCraigslistSearchHtml,
} from "@/lib/sources/craigslist";
import { SourceHttpError } from "@/lib/sources/types";
import { fixtureResponse, readFixture } from "../helpers/fixtures";

const config = craigslistConfigSchema.parse({ site: "boston", category: "hss", query: "junk" });

describe("Craigslist parsers (hand-written fixtures)", () => {
  it("parses RSS items, canonicalizes URLs and drops off-site links", () => {
    const items = parseCraigslistRss(readFixture("craigslist/search.rss.xml"));
    expect(items.map((i) => i.externalId)).toEqual([
      "https://boston.craigslist.org/gbs/hss/d/somerville-need-old-couch-and-mattress/0000000101.html",
      "https://boston.craigslist.org/gbs/hss/d/quincy-garage-cleanout/0000000102.html",
      "https://boston.craigslist.org/gbs/hss/d/boston-junk-removal-cheap/0000000103.html",
    ]);
    expect(items[0]).toMatchObject({
      title: "Need old couch and mattress hauled away this week (Somerville)",
      author: null,
    });
    expect(items[0]!.body).toContain("queen mattress from a 2nd floor apartment.\nPlease text");
    expect(items[0]!.postedAt?.toISOString()).toBe("2026-11-20T14:15:00.000Z");
  });

  it("parses the static search page, resolving relative links", () => {
    const url = buildCraigslistSearchUrl({ ...config, format: "html" });
    const items = parseCraigslistSearchHtml(readFixture("craigslist/search.html"), url);
    expect(items).toHaveLength(2);
    expect(items[1]).toMatchObject({
      externalId: "https://boston.craigslist.org/gbs/hss/d/medford-basement-full-of-old-furniture/0000000202.html",
      title: "Basement full of old furniture",
      locationHint: "Medford",
      body: "",
    });
  });

  it("parses a posting page body without print boilerplate", () => {
    const posting = parseCraigslistPosting(readFixture("craigslist/posting.html"));
    expect(posting.title).toBe("Need couch hauled away");
    expect(posting.locationHint).toBe("Cambridge");
    expect(posting.body).toBe(
      "Old pull-out couch on the first floor, easy access from the driveway.\nNeeds to be gone before the 30th. Paying cash.",
    );
    expect(posting.body).not.toContain("QR Code");
    expect(posting.postedAt?.toISOString()).toBe("2026-11-19T23:30:00.000Z");
  });

  it("validates config strictly", () => {
    expect(buildCraigslistSearchUrl(config)).toBe(
      "https://boston.craigslist.org/search/hss?query=junk&format=rss",
    );
    expect(craigslistConfigSchema.safeParse({ site: "Boston!", category: "hss" }).success).toBe(false);
    expect(craigslistConfigSchema.safeParse({ site: "boston", category: "hss", proxy: "x" }).success).toBe(false);
    expect(craigslistConfigSchema.safeParse({ site: "boston", category: "hss", requestDelayMs: 10 }).success).toBe(
      false,
    );
  });
});

describe("Craigslist live-access guard", () => {
  it.each([undefined, "", "false", "TRUE", "1", "yes", " true"])(
    "makes no network request when CRAIGSLIST_LIVE_ACCESS_APPROVED=%j",
    async (flag) => {
      if (flag !== undefined) vi.stubEnv("CRAIGSLIST_LIVE_ACCESS_APPROVED", flag);
      await expect(fetchCraigslistItems(config)).rejects.toBeInstanceOf(SourceAccessDisabledError);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it("never fetches a sample-data source, even when approved", async () => {
    vi.stubEnv("CRAIGSLIST_LIVE_ACCESS_APPROVED", "true");
    await expect(fetchCraigslistItems({ ...config, sampleData: true })).rejects.toThrow(/never fetched/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("when approved, requests only the configured search URL with an honest user agent (stubbed)", async () => {
    vi.stubEnv("CRAIGSLIST_LIVE_ACCESS_APPROVED", "true");
    const fetchMock = vi.mocked(fetch).mockResolvedValue(fixtureResponse(readFixture("craigslist/search.rss.xml")));

    const result = await fetchCraigslistItems(config);

    expect(result.items).toHaveLength(3);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://boston.craigslist.org/search/hss?query=junk&format=rss");
    expect(new Headers(init?.headers).get("User-Agent")).toMatch(/^AILeadEngine\//);
  });

  it("stops on HTTP 403 without retrying", async () => {
    vi.stubEnv("CRAIGSLIST_LIVE_ACCESS_APPROVED", "true");
    const fetchMock = vi.mocked(fetch).mockResolvedValue(fixtureResponse("blocked", { status: 403 }));
    await expect(fetchCraigslistItems(config)).rejects.toBeInstanceOf(SourceHttpError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
