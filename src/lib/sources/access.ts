import type { SourceType } from "@prisma/client";

/**
 * HARD SAFETY GUARD for live platform access.
 *
 * Craigslist and Reddit both require written approval/licensing before automated
 * access (see TODO.md, Phase 1 tasks 2–3). Every network request a source module
 * makes MUST go through `guardedSourceFetch`, which refuses to touch the network
 * unless that source's approval flag is set to exactly "true" on the server.
 *
 * Set a flag only after the business holds the platform's written approval.
 * Nothing in this module retries around blocks, rotates identities, or uses
 * proxies / browser automation / cookies — a refusal from the platform is final.
 */

export const LIVE_ACCESS_FLAGS = {
  craigslist: "CRAIGSLIST_LIVE_ACCESS_APPROVED",
  reddit: "REDDIT_LIVE_ACCESS_APPROVED",
} as const satisfies Partial<Record<SourceType, string>>;

export type GuardedSourceType = keyof typeof LIVE_ACCESS_FLAGS;

export class SourceAccessDisabledError extends Error {
  constructor(public readonly sourceType: SourceType) {
    const flag = (LIVE_ACCESS_FLAGS as Partial<Record<SourceType, string>>)[sourceType];
    super(
      flag
        ? `Live ${sourceType} access is disabled: ${flag} is not "true" (awaiting written platform approval)`
        : `Live access for source type "${sourceType}" is not implemented`,
    );
    this.name = "SourceAccessDisabledError";
  }
}

/** True only when the source's approval flag is exactly the string "true". */
export function isLiveAccessApproved(sourceType: SourceType): boolean {
  const flag = (LIVE_ACCESS_FLAGS as Partial<Record<SourceType, string>>)[sourceType];
  return Boolean(flag) && process.env[flag!] === "true";
}

export function assertLiveAccessApproved(sourceType: SourceType): void {
  if (!isLiveAccessApproved(sourceType)) throw new SourceAccessDisabledError(sourceType);
}

const REQUEST_TIMEOUT_MS = 20_000;

/**
 * The only function source modules may use to reach a platform. Checks the
 * approval flag on every call (not just once per run) before any network I/O.
 */
export async function guardedSourceFetch(
  sourceType: SourceType,
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  assertLiveAccessApproved(sourceType);
  return fetch(url, { ...init, redirect: "follow", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
}
