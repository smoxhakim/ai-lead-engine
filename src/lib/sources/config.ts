import type { SourceType } from "@prisma/client";
import { z } from "zod";
import { getSourceAdapter } from "./registry";

/** Source types that can be configured in Phase 1 (others arrive in Phase 2). */
export const PHASE1_SOURCE_TYPES = ["craigslist", "reddit"] as const satisfies readonly SourceType[];

export const createSourceSchema = z
  .object({
    type: z.enum(PHASE1_SOURCE_TYPES),
    name: z.string().trim().min(1).max(120),
    config: z.record(z.unknown()),
    enabled: z.boolean().default(false),
  })
  .strict();

export const updateSourceSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    config: z.record(z.unknown()).optional(),
    enabled: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Nothing to update");

export type ConfigValidation = { ok: true; config: Record<string, unknown> } | { ok: false; issues: string[] };

/** Validates a source's type-specific JSON config with that source module's Zod schema. */
export function validateSourceConfig(type: SourceType, config: unknown): ConfigValidation {
  const adapter = getSourceAdapter(type);
  if (!adapter) return { ok: false, issues: [`Source type "${type}" is not supported in Phase 1`] };
  const parsed = adapter.configSchema.safeParse(config);
  if (!parsed.success) {
    return { ok: false, issues: parsed.error.issues.map((i) => `${i.path.join(".") || "config"}: ${i.message}`) };
  }
  return { ok: true, config: parsed.data as Record<string, unknown> };
}

export const EXAMPLE_CONFIGS: Record<(typeof PHASE1_SOURCE_TYPES)[number], object> = {
  craigslist: { site: "boston", category: "hss", query: "junk removal", format: "rss" },
  reddit: { subreddit: "boston", queries: ["junk removal", "haul away", "cleanout"], timeRange: "week" },
};
