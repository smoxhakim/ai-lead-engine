import { Redis } from "@upstash/redis";
import { getUpstashEnv } from "./env";

/**
 * Fixed-window rate limiter on Upstash Redis (ARCHITECTURE.md: rate limiting on
 * public-facing auth routes). Returns `allowed: true` when Upstash is not configured
 * so local development works; production must set UPSTASH_REDIS_* (see README).
 */

let client: Redis | null | undefined;
let warned = false;

function getRedis(): Redis | null {
  if (client !== undefined) return client;
  const env = getUpstashEnv();
  client = env ? new Redis({ url: env.url, token: env.token }) : null;
  return client;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  enforced: boolean;
}

export async function checkRateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  const redis = getRedis();
  if (!redis) {
    if (!warned && process.env.NODE_ENV === "production") {
      console.warn("[rateLimit] UPSTASH_REDIS_* not configured — rate limiting is disabled");
      warned = true;
    }
    return { allowed: true, remaining: limit, enforced: false };
  }

  const windowKey = `rl:${key}:${Math.floor(Date.now() / 1000 / windowSeconds)}`;
  const count = await redis.incr(windowKey);
  if (count === 1) await redis.expire(windowKey, windowSeconds);
  return { allowed: count <= limit, remaining: Math.max(0, limit - count), enforced: true };
}
