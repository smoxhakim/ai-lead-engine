import { beforeEach, describe, expect, it, vi } from "vitest";
import { SourceAccessDisabledError } from "@/lib/sources/access";
import {
  buildRedditSearchUrl,
  fetchRedditItems,
  parseRedditListing,
  redditConfigSchema,
  resetRedditTokenCache,
} from "@/lib/sources/reddit";
import { SourceHttpError } from "@/lib/sources/types";
import { fixtureResponse, readFixture } from "../helpers/fixtures";

const listing = () => JSON.parse(readFixture("reddit/search.json"));
const config = redditConfigSchema.parse({ subreddit: "sampletown", queries: ["junk removal", "haul away"] });

function stubRedditCredentials() {
  vi.stubEnv("REDDIT_CLIENT_ID", "test-client-id");
  vi.stubEnv("REDDIT_CLIENT_SECRET", "test-client-secret");
  vi.stubEnv("REDDIT_USER_AGENT", "server:ai-lead-engine:v0.1.0 (by /u/test_account)");
}

describe("Reddit listing parser (hand-written fixture)", () => {
  it("keeps live posts and skips removed, deleted, stickied, comments and bad permalinks", () => {
    const items = parseRedditListing(listing());
    expect(items.map((i) => i.externalId)).toEqual([
      "https://www.reddit.com/r/sampletown/comments/sample01/anyone_know_someone_who_can_haul_away_an_old/",
      "https://www.reddit.com/r/sampletown/comments/sample02/office_move_need_20_old_desks_and_cubicle/",
      "https://www.reddit.com/r/sampletown/comments/sample03/best_pizza_near_the_common/",
    ]);
    expect(items[0]).toMatchObject({ author: "sample_user_1", locationHint: null });
    expect(items[0]!.postedAt?.getTime()).toBe(1795350000 * 1000);
  });

  it("rejects payloads that are not a Listing", () => {
    expect(() => parseRedditListing({ kind: "t3", data: {} })).toThrow();
  });

  it("builds a subreddit-restricted search URL", () => {
    expect(buildRedditSearchUrl(config, "junk removal")).toBe(
      "https://oauth.reddit.com/r/sampletown/search?q=junk+removal&restrict_sr=1&sort=new&t=week&limit=50&raw_json=1",
    );
    expect(redditConfigSchema.safeParse({ subreddit: "r/boston" }).success).toBe(false);
  });
});

describe("Reddit live-access guard", () => {
  beforeEach(() => resetRedditTokenCache());

  it.each([undefined, "false", "True", "1"])(
    "makes no request and reads no credentials when REDDIT_LIVE_ACCESS_APPROVED=%j",
    async (flag) => {
      stubRedditCredentials();
      if (flag !== undefined) vi.stubEnv("REDDIT_LIVE_ACCESS_APPROVED", flag);
      await expect(fetchRedditItems(config)).rejects.toBeInstanceOf(SourceAccessDisabledError);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it("requires valid OAuth credentials and a Reddit-format User-Agent before any request", async () => {
    vi.stubEnv("REDDIT_LIVE_ACCESS_APPROVED", "true");
    stubRedditCredentials();
    vi.stubEnv("REDDIT_USER_AGENT", "Mozilla/5.0 (Windows NT 10.0)");
    await expect(fetchRedditItems(config)).rejects.toThrow(/REDDIT_USER_AGENT/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("when approved, authenticates via OAuth and searches each query (stubbed responses)", async () => {
    vi.stubEnv("REDDIT_LIVE_ACCESS_APPROVED", "true");
    stubRedditCredentials();
    const fetchMock = vi.mocked(fetch).mockImplementation(async (input) => {
      if (String(input).endsWith("/api/v1/access_token")) {
        return fixtureResponse(JSON.stringify({ access_token: "tok", expires_in: 3600 }));
      }
      return fixtureResponse(JSON.stringify(listing()), { headers: { "x-ratelimit-remaining": "95" } });
    });

    const result = await fetchRedditItems(config);

    expect(result).toMatchObject({ partial: false, warnings: [] });
    expect(result.items).toHaveLength(3); // the same posts from both queries are de-duplicated
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const [tokenUrl, tokenInit] = fetchMock.mock.calls[0]!;
    expect(tokenUrl).toBe("https://www.reddit.com/api/v1/access_token");
    expect(new Headers(tokenInit?.headers).get("Authorization")).toBe(
      `Basic ${Buffer.from("test-client-id:test-client-secret").toString("base64")}`,
    );
    const searchHeaders = new Headers(fetchMock.mock.calls[1]![1]?.headers);
    expect(searchHeaders.get("Authorization")).toBe("Bearer tok");
    expect(searchHeaders.get("User-Agent")).toBe("server:ai-lead-engine:v0.1.0 (by /u/test_account)");
  });

  it("stops early when rate-limit headroom is low", async () => {
    vi.stubEnv("REDDIT_LIVE_ACCESS_APPROVED", "true");
    stubRedditCredentials();
    vi.mocked(fetch).mockImplementation(async (input) =>
      String(input).endsWith("/access_token")
        ? fixtureResponse(JSON.stringify({ access_token: "tok", expires_in: 3600 }))
        : fixtureResponse(JSON.stringify(listing()), { headers: { "x-ratelimit-remaining": "3" } }),
    );
    const result = await fetchRedditItems(config);
    expect(result.partial).toBe(true);
    expect(result.warnings[0]).toMatch(/Stopped after 1\/2 queries/);
    expect(fetch).toHaveBeenCalledTimes(2); // token + first query only
  });

  it("does not retry when Reddit refuses", async () => {
    vi.stubEnv("REDDIT_LIVE_ACCESS_APPROVED", "true");
    stubRedditCredentials();
    vi.mocked(fetch).mockResolvedValue(fixtureResponse("{}", { status: 401 }));
    await expect(fetchRedditItems(config)).rejects.toBeInstanceOf(SourceHttpError);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
