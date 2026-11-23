import type { OrgDb } from "@/lib/tenant";

/**
 * Phase 1 duplicate detection (ARCHITECTURE.md: "URL unique index + text-hash
 * near-match"), run before a lead is created:
 *   1. exact URL — a lead with the same source URL already exists in the org
 *      (also enforced by the lead (org_id, source_url) unique index);
 *   2. near-identical text — 64-bit SimHash over normalized words; fingerprints
 *      within a small Hamming distance are the same post (reposts, cross-posts,
 *      minor edits). Cross-source fuzzy matching (embeddings/trigram) is Phase 2.
 *
 * Threshold calibration (classified-ad length posts, ~25 words): one-word edits,
 * added titles and truncation measured at distance 6–8, while different posts on
 * the same topic (e.g. another Quincy cleanout) measured 20–30. Word-level
 * features separate these far better than 3-word shingles on short text.
 */

export const NEAR_DUPLICATE_MAX_DISTANCE = 10;
/** Below this many tokens SimHash is unreliable, so only identical fingerprints match. */
export const MIN_TOKENS_FOR_NEAR_MATCH = 8;
export const NEAR_DUPLICATE_WINDOW_DAYS = 30;
const MAX_CANDIDATES = 5000;

const MASK_64 = (1n << 64n) - 1n;
const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;

export function tokenize(text: string): string[] {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter(Boolean);
}

function fnv1a64(value: string): bigint {
  let hash = FNV_OFFSET;
  for (const byte of new TextEncoder().encode(value)) {
    hash ^= BigInt(byte);
    hash = (hash * FNV_PRIME) & MASK_64;
  }
  return hash;
}

export interface TextFingerprint {
  /** Unsigned 64-bit SimHash. */
  hash: bigint;
  tokenCount: number;
}

export function textFingerprint(text: string): TextFingerprint {
  const tokens = tokenize(text);
  const weights = new Array<number>(64).fill(0);
  for (const token of tokens) {
    const h = fnv1a64(token);
    for (let bit = 0; bit < 64; bit++) weights[bit]! += (h >> BigInt(bit)) & 1n ? 1 : -1;
  }
  let hash = 0n;
  for (let bit = 0; bit < 64; bit++) if (weights[bit]! > 0) hash |= 1n << BigInt(bit);
  return { hash, tokenCount: tokens.length };
}

export function hammingDistance(a: bigint, b: bigint): number {
  let x = (a ^ b) & MASK_64;
  let count = 0;
  while (x) {
    x &= x - 1n;
    count++;
  }
  return count;
}

/** Postgres BIGINT is signed; store the unsigned hash reinterpreted as signed. */
export const toStoredFingerprint = (hash: bigint) => BigInt.asIntN(64, hash);
export const fromStoredFingerprint = (stored: bigint) => BigInt.asUintN(64, stored);

export function isNearDuplicate(a: TextFingerprint, b: { hash: bigint }): boolean {
  const limit = a.tokenCount >= MIN_TOKENS_FOR_NEAR_MATCH ? NEAR_DUPLICATE_MAX_DISTANCE : 0;
  return hammingDistance(a.hash, b.hash) <= limit;
}

export async function findLeadBySourceUrl(orgDb: OrgDb, sourceUrl: string) {
  return orgDb.lead.findFirst({ where: { sourceUrl }, select: { id: true } });
}

export interface NearDuplicateMatch {
  /** The canonical lead of the matched group (the first lead seen for this content). */
  canonicalLeadId: string;
  matchedLeadId: string;
  distance: number;
}

/** Finds an existing lead in the org whose text is near-identical (recent window). */
export async function findNearDuplicateLead(
  orgDb: OrgDb,
  fingerprint: TextFingerprint,
  now = new Date(),
): Promise<NearDuplicateMatch | null> {
  const since = new Date(now.getTime() - NEAR_DUPLICATE_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const candidates = await orgDb.lead.findMany({
    where: { textFingerprint: { not: null }, discoveredAt: { gte: since } },
    select: { id: true, textFingerprint: true, dedupeGroup: { select: { canonicalLeadId: true } } },
    orderBy: { discoveredAt: "asc" },
    take: MAX_CANDIDATES,
  });

  let best: NearDuplicateMatch | null = null;
  for (const candidate of candidates) {
    const hash = fromStoredFingerprint(candidate.textFingerprint!);
    if (!isNearDuplicate(fingerprint, { hash })) continue;
    const distance = hammingDistance(fingerprint.hash, hash);
    if (!best || distance < best.distance) {
      best = {
        canonicalLeadId: candidate.dedupeGroup?.canonicalLeadId ?? candidate.id,
        matchedLeadId: candidate.id,
        distance,
      };
      if (distance === 0) break;
    }
  }
  return best;
}
