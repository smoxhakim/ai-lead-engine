import { db } from "@/lib/db";
import { DEFAULT_JUNK_REMOVAL_KEYWORDS } from "./keywords";

export { DEFAULT_JUNK_REMOVAL_KEYWORDS };

/**
 * Cheap keyword/regex pre-filter that runs before any LLM call (ARCHITECTURE.md:
 * "cheap heuristic pre-filter (keyword/regex) before any LLM call to control cost").
 * It is deliberately permissive on demand signals (the LLM makes the real call) and
 * only rejects posts with no demand keyword at all, or obvious provider adverts.
 */

/** Phrases typical of service-provider adverts (not customers). Two or more => reject. */
const PROVIDER_AD_SIGNALS = [
  "licensed and insured",
  "licensed & insured",
  "fully insured",
  "free estimate",
  "free estimates",
  "call us",
  "call or text us",
  "our company",
  "our team",
  "we haul",
  "we remove",
  "we offer",
  "same day service",
  "cheap rates",
  "best rates",
  "lowest prices",
  "book now",
];

export function normalizeForMatching(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function phraseRegex(phrase: string): RegExp {
  const escaped = normalizeForMatching(phrase)
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/[ -]+/g, "[\\s-]*"); // "clean out" also matches "clean-out" / "cleanout"
  return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`);
}

export interface PrefilterResult {
  passed: boolean;
  matchedKeywords: string[];
  providerSignals: string[];
  reason: string;
}

export function runKeywordPrefilter(rawText: string, keywords: readonly string[]): PrefilterResult {
  const text = normalizeForMatching(rawText);
  const matchedKeywords = keywords.filter((keyword) => phraseRegex(keyword).test(text));
  const providerSignals = PROVIDER_AD_SIGNALS.filter((signal) => phraseRegex(signal).test(text));

  if (matchedKeywords.length === 0) {
    return { passed: false, matchedKeywords, providerSignals, reason: "no service keyword" };
  }
  if (providerSignals.length >= 2) {
    return { passed: false, matchedKeywords, providerSignals, reason: "looks like a service-provider advert" };
  }
  return { passed: true, matchedKeywords, providerSignals, reason: "keyword match" };
}

/** Active keywords for an org: its own templates plus global defaults. */
export async function findCategoryKeywords(orgId: string): Promise<string[]> {
  const templates = await db.serviceCategoryTemplate.findMany({
    where: { active: true, OR: [{ orgId }, { orgId: null }] },
    select: { keywords: true },
  });
  const keywords = [...new Set(templates.flatMap((t) => t.keywords))];
  if (keywords.length === 0) {
    console.warn("[prefilter] no active ServiceCategoryTemplate found; using built-in defaults (run db:seed)");
    return DEFAULT_JUNK_REMOVAL_KEYWORDS;
  }
  return keywords;
}

/** Kept for the documented classifyPost.ts interface. */
export function passesKeywordPrefilter(rawText: string, keywords: readonly string[] = DEFAULT_JUNK_REMOVAL_KEYWORDS) {
  return runKeywordPrefilter(rawText, keywords).passed;
}
