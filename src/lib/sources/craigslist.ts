import * as cheerio from "cheerio";
import { z } from "zod";
import { assertLiveAccessApproved, guardedSourceFetch } from "./access";
import {
  type DiscoveredItem,
  type FetchResult,
  type SourceAdapter,
  SourceHttpError,
  sleep,
  sourceUserAgent,
} from "./types";

/**
 * Craigslist source (ARCHITECTURE.md: "RSS/HTML parse via Cheerio", no official API).
 *
 * STATUS: offline only. Craigslist's Terms of Use prohibit automated collection
 * without a separate written license, and its RSS endpoint returned HTTP 403
 * ("Your request has been blocked") during the availability check. Live requests
 * are impossible unless CRAIGSLIST_LIVE_ACCESS_APPROVED="true" (see access.ts).
 *
 * The parsers are written against Craigslist's publicly documented RSS 1.0 format
 * and its static (no-JS) search markup, and are tested only against hand-written
 * fixtures in fixtures/craigslist/. They have NOT been verified against live pages.
 */

export const craigslistConfigSchema = z
  .object({
    /** Craigslist site subdomain, e.g. "boston". */
    site: z.string().regex(/^[a-z]{2,30}$/, "lowercase site subdomain, e.g. boston"),
    /** Section code, e.g. "hss" (household services), "zip" (free stuff), "lbg" (labor gigs). */
    category: z.string().regex(/^[a-z]{3}$/, "three-letter section code, e.g. hss"),
    query: z.string().trim().max(100).optional(),
    format: z.enum(["rss", "html"]).default("rss"),
    /** Fetch each posting page for the full body (one extra request per item). */
    fetchPostingDetails: z.boolean().default(false),
    maxItemsPerRun: z.number().int().min(1).max(100).default(50),
    /** Delay between requests to the same site, to stay well within fair use. */
    requestDelayMs: z.number().int().min(1000).max(60_000).default(3000),
    /** Marks a sample-data source created from fixtures; it is never fetched. */
    sampleData: z.literal(true).optional(),
  })
  .strict();

export type CraigslistConfig = z.infer<typeof craigslistConfigSchema>;

export function buildCraigslistSearchUrl(config: CraigslistConfig): string {
  const url = new URL(`https://${config.site}.craigslist.org/search/${config.category}`);
  if (config.query) url.searchParams.set("query", config.query);
  if (config.format === "rss") url.searchParams.set("format", "rss");
  return url.toString();
}

/** Accepts only https posting URLs on *.craigslist.org; strips query/hash. */
export function canonicalCraigslistUrl(raw: string, base?: string): string | null {
  try {
    const url = new URL(raw.trim(), base);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!/^[a-z0-9-]+\.craigslist\.org$/.test(url.hostname)) return null;
    if (!/\/\d{6,}\.html$/.test(url.pathname)) return null; // posting pages end in /<postingId>.html
    return `https://${url.hostname}${url.pathname}`;
  } catch {
    return null;
  }
}

function cleanText(value: string): string {
  return value.replace(/ /g, " ").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
}

function htmlToText(fragment: string): string {
  if (!fragment.trim()) return "";
  const $ = cheerio.load(`<div id="root">${fragment}</div>`);
  $("br").replaceWith("\n");
  $("p, li, div").each((_, el) => {
    $(el).append("\n");
  });
  return cleanText($("#root").text());
}

function parseDate(value: string | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value.trim());
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Parses Craigslist search RSS (RSS 1.0/RDF with dc:date; RSS 2.0 pubDate tolerated). */
export function parseCraigslistRss(xml: string): DiscoveredItem[] {
  const $ = cheerio.load(xml, { xml: true });
  const items: DiscoveredItem[] = [];
  $("item").each((_, el) => {
    const item = $(el);
    const link = item.children("link").first().text() || item.attr("rdf:about") || "";
    const externalId = canonicalCraigslistUrl(link);
    if (!externalId) return;
    const title = cleanText(item.children("title").first().text());
    if (!title) return;
    items.push({
      externalId,
      title,
      body: htmlToText(item.children("description").first().text()),
      author: null, // Craigslist posts are anonymous
      postedAt: parseDate(item.children("dc\\:date").first().text() || item.children("pubDate").first().text()),
      locationHint: null,
    });
  });
  return items;
}

/** Parses the static (no-JS) Craigslist search results list. Titles only — bodies need posting pages. */
export function parseCraigslistSearchHtml(html: string, pageUrl: string): DiscoveredItem[] {
  const $ = cheerio.load(html);
  const items: DiscoveredItem[] = [];
  $("li.cl-static-search-result").each((_, el) => {
    const li = $(el);
    const externalId = canonicalCraigslistUrl(li.find("a").first().attr("href") ?? "", pageUrl);
    if (!externalId) return;
    const title = cleanText(li.find(".title").first().text() || li.attr("title") || "");
    if (!title) return;
    const location = cleanText(li.find(".location").first().text());
    items.push({
      externalId,
      title,
      body: "",
      author: null,
      postedAt: null,
      locationHint: location || null,
    });
  });
  return items;
}

export interface CraigslistPosting {
  title: string | null;
  body: string;
  postedAt: Date | null;
  locationHint: string | null;
}

/** Parses a single posting page (#postingbody, posted <time>, title, neighborhood). */
export function parseCraigslistPosting(html: string): CraigslistPosting {
  const $ = cheerio.load(html);
  const bodyEl = $("#postingbody").first().clone();
  bodyEl.find(".print-information, .print-qrcode-container, script, style").remove();
  const neighborhood = cleanText($(".postingtitletext small").first().text()).replace(/^\(|\)$/g, "");
  return {
    title: cleanText($("#titletextonly").first().text()) || null,
    body: htmlToText(bodyEl.html() ?? ""),
    postedAt: parseDate($(".postinginfos time[datetime], time.date.timeago[datetime]").first().attr("datetime")),
    locationHint: neighborhood || null,
  };
}

async function getText(url: string, accept: string): Promise<string> {
  const response = await guardedSourceFetch("craigslist", url, {
    headers: { "User-Agent": sourceUserAgent(), Accept: accept },
  });
  if (!response.ok) throw new SourceHttpError("craigslist", response.status, url);
  return response.text();
}

export async function fetchCraigslistItems(config: CraigslistConfig): Promise<FetchResult> {
  assertLiveAccessApproved("craigslist"); // fail before any work if not approved
  if (config.sampleData) throw new Error("Sample-data sources are never fetched");

  const searchUrl = buildCraigslistSearchUrl(config);
  const page =
    config.format === "rss"
      ? parseCraigslistRss(await getText(searchUrl, "application/rss+xml, application/xml"))
      : parseCraigslistSearchHtml(await getText(searchUrl, "text/html"), searchUrl);

  const warnings: string[] = [];
  let partial = page.length > config.maxItemsPerRun;
  const items = page.slice(0, config.maxItemsPerRun);

  if (config.fetchPostingDetails) {
    for (const item of items) {
      await sleep(config.requestDelayMs);
      try {
        const posting = parseCraigslistPosting(await getText(item.externalId, "text/html"));
        item.body = posting.body || item.body;
        item.postedAt = posting.postedAt ?? item.postedAt;
        item.locationHint = posting.locationHint ?? item.locationHint;
      } catch (error) {
        if (error instanceof SourceHttpError && [401, 403, 429].includes(error.status)) {
          warnings.push(error.message);
          partial = true;
          break; // the platform refused — stop immediately, never retry around it
        }
        warnings.push(`Posting fetch failed: ${(error as Error).message}`);
        partial = true;
      }
    }
  }

  return { items, partial, warnings };
}

export const craigslistAdapter: SourceAdapter<CraigslistConfig> = {
  type: "craigslist",
  configSchema: craigslistConfigSchema,
  fetchItems: fetchCraigslistItems,
};
