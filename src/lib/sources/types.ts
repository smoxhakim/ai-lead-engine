import type { SourceType } from "@prisma/client";
import type { z } from "zod";

/** One post/listing found by a source, before it is stored as a RawDiscoveryItem. */
export interface DiscoveredItem {
  /** Canonical post URL — becomes RawDiscoveryItem.external_id (unique per source). */
  externalId: string;
  title: string;
  body: string;
  author: string | null;
  postedAt: Date | null;
  /** Location text shown by the platform (e.g. Craigslist neighborhood), if any. Unverified. */
  locationHint: string | null;
}

export interface FetchResult {
  items: DiscoveredItem[];
  /** True when the run stopped early (rate limit headroom, item cap, partial failures). */
  partial: boolean;
  warnings: string[];
}

export interface SourceAdapter<Config> {
  type: SourceType;
  configSchema: z.ZodType<Config, z.ZodTypeDef, unknown>;
  /** Live fetch. Must route every request through guardedSourceFetch(). */
  fetchItems(config: Config): Promise<FetchResult>;
}

/** Thrown when a platform answers with an error status. Not retried around. */
export class SourceHttpError extends Error {
  constructor(
    public readonly sourceType: SourceType,
    public readonly status: number,
    url: string,
  ) {
    const blocked = status === 401 || status === 403 || status === 429;
    super(
      `${sourceType} responded HTTP ${status} for ${new URL(url).pathname}` +
        (blocked ? " — access refused/limited by the platform; not retrying" : ""),
    );
    this.name = "SourceHttpError";
  }
}

export function rawTextFor(item: DiscoveredItem): string {
  const parts = [item.title.trim(), item.body.trim()];
  if (item.locationHint) parts.push(`Location (as posted): ${item.locationHint.trim()}`);
  return parts.filter(Boolean).join("\n\n");
}

/** Honest, identifying User-Agent for direct HTTP sources (never a spoofed browser UA). */
export function sourceUserAgent(): string {
  return process.env.SOURCE_HTTP_USER_AGENT?.trim() || "AILeadEngine/0.1 (internal lead discovery)";
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
