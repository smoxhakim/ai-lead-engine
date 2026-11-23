import { afterEach, beforeEach, vi } from "vitest";

/**
 * Safety net: no test may reach the real network (Craigslist, Reddit, OpenAI,
 * Resend, Trigger.dev, ...). Any fetch that a test has not explicitly stubbed
 * throws. Prisma talks to Postgres over its own engine, not fetch.
 */
export const BLOCKED_NETWORK_MESSAGE = "Real network access is blocked in tests";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown) => {
      throw new Error(`${BLOCKED_NETWORK_MESSAGE}: ${String(input)}`);
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
