import { z } from "zod";

export const INTENT_CATEGORIES = [
  "hauling",
  "cleanout",
  "furniture_removal",
  "construction_debris",
  "estate_sale",
  "moving",
  "other",
] as const;

export const PROPERTY_TYPES = ["residential", "commercial", "unknown"] as const;

/** Who wrote the post — only customers can become leads. */
export const POSTER_ROLES = [
  "seeking_service", // wants something hauled/cleared/removed
  "giving_away_items", // wants items gone (free/curb alert) — removal opportunity
  "service_provider", // advertising hauling/junk services
  "general_discussion", // talk, questions, news — no concrete need
  "other",
] as const;

/**
 * Shape requested from the LLM via structured outputs. Every field is required
 * (nullable where optional) and has no numeric range keywords, because structured
 * outputs only support a JSON-schema subset. Ranges are enforced by
 * `classificationSchema` below after the response is received.
 */
export const llmClassificationSchema = z.object({
  is_lead: z.boolean(),
  confidence: z.number(),
  poster_role: z.enum(POSTER_ROLES),
  intent_category: z.enum(INTENT_CATEGORIES),
  property_type: z.enum(PROPERTY_TYPES),
  location_text: z.string().nullable(),
  service_summary: z.string(),
});

/** Validated classification — used for fresh LLM output and for cache reads. */
export const classificationSchema = llmClassificationSchema.extend({
  confidence: z.number().min(0).max(1),
  location_text: z.string().trim().max(200).nullable(),
  service_summary: z.string().trim().max(300),
});

export type Classification = z.infer<typeof classificationSchema>;

/** Leads need a customer-side role, a positive judgement and enough confidence. */
export const LEAD_CONFIDENCE_THRESHOLD = 0.5;

export function qualifiesAsLead(result: Classification): boolean {
  return (
    result.is_lead &&
    (result.poster_role === "seeking_service" || result.poster_role === "giving_away_items") &&
    result.confidence >= LEAD_CONFIDENCE_THRESHOLD
  );
}
