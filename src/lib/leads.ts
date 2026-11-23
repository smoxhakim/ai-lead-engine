import { IntentCategory, LeadStatus, Prisma, PropertyType } from "@prisma/client";
import { z } from "zod";
import type { OrgDb } from "@/lib/tenant";

export const LEAD_PAGE_SIZE = 50;

/** Statuses offered in the Phase 1 dashboard (PRD Phase 1 item 6). */
export const PHASE1_STATUSES = ["new", "contacted", "won", "lost", "not_relevant"] as const satisfies readonly LeadStatus[];

const optionalEnum = <T extends Record<string, string>>(values: T) =>
  z.preprocess((v) => (v === "" || v === "all" ? undefined : v), z.nativeEnum(values).optional());

export const leadListQuerySchema = z.object({
  status: optionalEnum(LeadStatus),
  category: optionalEnum(IntentCategory),
  property_type: optionalEnum(PropertyType),
  source_id: z.preprocess((v) => (v === "" ? undefined : v), z.string().uuid().optional()),
  show_duplicates: z.preprocess((v) => v === "1" || v === "true" || v === true, z.boolean()).default(false),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

export type LeadListQuery = z.infer<typeof leadListQuerySchema>;

export const updateLeadSchema = z.object({ status: z.nativeEnum(LeadStatus) }).strict();

const leadListSelect = {
  id: true,
  sourceUrl: true,
  rawTextSnippet: true,
  discoveredAt: true,
  postedAt: true,
  aiConfidenceScore: true,
  intentCategory: true,
  propertyType: true,
  locationText: true,
  inServiceArea: true,
  status: true,
  dedupeGroupId: true,
  source: { select: { id: true, name: true, type: true } },
  canonicalOf: { select: { _count: { select: { members: true } } } },
} satisfies Prisma.LeadSelect;

export type LeadListItem = Prisma.LeadGetPayload<{ select: typeof leadListSelect }>;

export async function listLeads(orgDb: OrgDb, query: LeadListQuery) {
  const where: Prisma.LeadWhereInput = {
    ...(query.status && { status: query.status }),
    ...(query.category && { intentCategory: query.category }),
    ...(query.property_type && { propertyType: query.property_type }),
    ...(query.source_id && { sourceId: query.source_id }),
    // Non-canonical near-duplicates are hidden unless asked for (PRD: "so the same post isn't shown twice").
    ...(!query.show_duplicates && { dedupeGroupId: null }),
  };
  const [leads, total] = await Promise.all([
    orgDb.lead.findMany({
      where,
      select: leadListSelect,
      orderBy: [{ discoveredAt: "desc" }, { id: "asc" }],
      skip: (query.page - 1) * LEAD_PAGE_SIZE,
      take: LEAD_PAGE_SIZE,
    }),
    orgDb.lead.count({ where }),
  ]);
  return { leads, total, page: query.page, pageSize: LEAD_PAGE_SIZE };
}

/** Returns null when the lead doesn't exist in the caller's org. */
export async function updateLeadStatus(orgDb: OrgDb, leadId: string, status: LeadStatus) {
  const { count } = await orgDb.lead.updateMany({ where: { id: leadId }, data: { status } });
  if (count === 0) return null;
  return orgDb.lead.findUnique({ where: { id: leadId }, select: { id: true, status: true, updatedAt: true } });
}

/** Leads loaded from fixtures carry sample:// URLs and must always be labeled as sample data. */
export function isSampleUrl(url: string): boolean {
  return url.startsWith("sample://");
}

export function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

export const label = (value: string) => value.replace(/_/g, " ");
