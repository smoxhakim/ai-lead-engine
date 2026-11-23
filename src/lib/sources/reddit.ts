import { z } from "zod";
import { getRedditEnv } from "@/lib/env";
import { assertLiveAccessApproved, guardedSourceFetch } from "./access";
import { type DiscoveredItem, type FetchResult, type SourceAdapter, SourceHttpError } from "./types";

/**
 * Reddit source via the official Data API (OAuth, subreddit search).
 *
 * STATUS: offline only. Reddit's Responsible Builder Policy requires explicit
 * approval before any API access, and written approval for commercial use.
 * Live requests are impossible unless REDDIT_LIVE_ACCESS_APPROVED="true".
 *
 * Compliance notes for when approval is granted (Reddit Data API Wiki):
 *  - OAuth is mandatory; free tier is 100 queries/minute per client id. This module
 *    stops a run early when the X-Ratelimit-Remaining header gets low.
 *  - Content deleted on Reddit must be deleted here too (Reddit recommends purging
 *    stored user content within 48h). A deletion-sync job is required before go-live.
 *
 * Tested only against hand-written fixtures shaped per Reddit's public API docs.
 */

const DEFAULT_QUERIES = ["junk removal", "haul away", "cleanout", "get rid of furniture"];

export const redditConfigSchema = z
  .object({
    subreddit: z.string().regex(/^[A-Za-z0-9_]{2,21}$/, "subreddit name without r/"),
    queries: z.array(z.string().trim().min(2).max(100)).min(1).max(10).default(DEFAULT_QUERIES),
    timeRange: z.enum(["day", "week", "month"]).default("week"),
    limitPerQuery: z.number().int().min(1).max(100).default(50),
    /** Stop the run when fewer than this many requests remain in the rate-limit window. */
    minRemainingRequests: z.number().int().min(1).max(50).default(10),
    /** Marks a sample-data source created from fixtures; it is never fetched. */
    sampleData: z.literal(true).optional(),
  })
  .strict();

export type RedditConfig = z.infer<typeof redditConfigSchema>;

const postSchema = z.object({
  id: z.string(),
  name: z.string(),
  title: z.string(),
  selftext: z.string().default(""),
  author: z.string().nullable().optional(),
  created_utc: z.number(),
  permalink: z.string().startsWith("/r/"),
  subreddit: z.string(),
  over_18: z.boolean().optional(),
  stickied: z.boolean().optional(),
  removed_by_category: z.string().nullable().optional(),
});

export const redditListingSchema = z.object({
  kind: z.literal("Listing"),
  data: z.object({
    after: z.string().nullable().optional(),
    children: z.array(z.object({ kind: z.string(), data: z.unknown() })),
  }),
});

function isRemoved(post: z.infer<typeof postSchema>): boolean {
  return (
    Boolean(post.removed_by_category) ||
    post.author === "[deleted]" ||
    post.selftext.trim() === "[removed]" ||
    post.selftext.trim() === "[deleted]"
  );
}

/** Parses a Data API search Listing into discovered items (posts only, removed/NSFW/stickied skipped). */
export function parseRedditListing(json: unknown): DiscoveredItem[] {
  const listing = redditListingSchema.parse(json);
  const items: DiscoveredItem[] = [];
  for (const child of listing.data.children) {
    if (child.kind !== "t3") continue;
    const parsed = postSchema.safeParse(child.data);
    if (!parsed.success) continue;
    const post = parsed.data;
    if (isRemoved(post) || post.over_18 || post.stickied) continue;
    items.push({
      externalId: `https://www.reddit.com${post.permalink}`,
      title: post.title.trim(),
      body: post.selftext.trim(),
      author: post.author ?? null,
      postedAt: new Date(post.created_utc * 1000),
      locationHint: null,
    });
  }
  return items;
}

export function buildRedditSearchUrl(config: RedditConfig, query: string): string {
  const url = new URL(`https://oauth.reddit.com/r/${config.subreddit}/search`);
  url.searchParams.set("q", query);
  url.searchParams.set("restrict_sr", "1");
  url.searchParams.set("sort", "new");
  url.searchParams.set("t", config.timeRange);
  url.searchParams.set("limit", String(config.limitPerQuery));
  url.searchParams.set("raw_json", "1");
  return url.toString();
}

const tokenSchema = z.object({ access_token: z.string().min(1), expires_in: z.number() });
let cachedToken: { value: string; expiresAt: number } | null = null;

/** Test hook: forget the cached OAuth token. */
export function resetRedditTokenCache() {
  cachedToken = null;
}

async function getAccessToken(env: ReturnType<typeof getRedditEnv>): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value;
  const url = "https://www.reddit.com/api/v1/access_token";
  const response = await guardedSourceFetch("reddit", url, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${env.REDDIT_CLIENT_ID}:${env.REDDIT_CLIENT_SECRET}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": env.REDDIT_USER_AGENT,
    },
    body: "grant_type=client_credentials",
  });
  if (!response.ok) throw new SourceHttpError("reddit", response.status, url);
  const token = tokenSchema.parse(await response.json());
  cachedToken = { value: token.access_token, expiresAt: Date.now() + token.expires_in * 1000 };
  return token.access_token;
}

export async function fetchRedditItems(config: RedditConfig): Promise<FetchResult> {
  assertLiveAccessApproved("reddit"); // before reading credentials or touching the network
  if (config.sampleData) throw new Error("Sample-data sources are never fetched");
  const env = getRedditEnv();
  const token = await getAccessToken(env);

  const found = new Map<string, DiscoveredItem>();
  const warnings: string[] = [];
  let partial = false;

  for (const [index, query] of config.queries.entries()) {
    const url = buildRedditSearchUrl(config, query);
    const response = await guardedSourceFetch("reddit", url, {
      headers: { Authorization: `Bearer ${token}`, "User-Agent": env.REDDIT_USER_AGENT },
    });
    if (!response.ok) throw new SourceHttpError("reddit", response.status, url);
    for (const item of parseRedditListing(await response.json())) {
      if (!found.has(item.externalId)) found.set(item.externalId, item);
    }

    const remaining = Number(response.headers.get("x-ratelimit-remaining"));
    if (Number.isFinite(remaining) && remaining < config.minRemainingRequests && index < config.queries.length - 1) {
      warnings.push(
        `Stopped after ${index + 1}/${config.queries.length} queries: rate-limit headroom low (${remaining} remaining)`,
      );
      partial = true;
      break;
    }
  }

  return { items: [...found.values()], partial, warnings };
}

export const redditAdapter: SourceAdapter<RedditConfig> = {
  type: "reddit",
  configSchema: redditConfigSchema,
  fetchItems: fetchRedditItems,
};
