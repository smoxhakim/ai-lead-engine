import type { SourceType } from "@prisma/client";
import { craigslistAdapter } from "./craigslist";
import { redditAdapter } from "./reddit";
import type { SourceAdapter } from "./types";

/**
 * Source modules implemented in Phase 1. Each is isolated so it can be disabled or
 * dropped without touching the rest of the pipeline. Types not listed here
 * (facebook_group, nextdoor, ...) are Phase 2 and are always skipped.
 */
const ADAPTERS: Partial<Record<SourceType, SourceAdapter<unknown>>> = {
  craigslist: craigslistAdapter as SourceAdapter<unknown>,
  reddit: redditAdapter as SourceAdapter<unknown>,
};

export function getSourceAdapter(type: SourceType): SourceAdapter<unknown> | undefined {
  return ADAPTERS[type];
}

/** Sample-data sources hold fixture items and are never fetched. */
export function isSampleSource(config: unknown): boolean {
  return typeof config === "object" && config !== null && (config as { sampleData?: unknown }).sampleData === true;
}
