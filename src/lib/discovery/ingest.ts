import type { OrgDb } from "@/lib/tenant";
import { rawTextFor, type DiscoveredItem } from "@/lib/sources/types";

const MAX_RAW_TEXT_LENGTH = 20_000;

export interface IngestTarget {
  orgId: string;
  sourceId: string;
  runId: string;
}

export interface IngestResult {
  itemsFound: number;
  newRawItemIds: string[];
}

/**
 * Writes discovered items as RawDiscoveryItems. Exact source duplicates are
 * dropped by the (source_id, external_id) unique index — re-scraping the same
 * post never creates a second raw item. Returns ids of newly created items only.
 */
export async function ingestItems(
  orgDb: OrgDb,
  target: IngestTarget,
  items: DiscoveredItem[],
): Promise<IngestResult> {
  const unique = new Map<string, DiscoveredItem>();
  for (const item of items) if (!unique.has(item.externalId)) unique.set(item.externalId, item);
  if (unique.size === 0) return { itemsFound: 0, newRawItemIds: [] };

  const created = await orgDb.rawDiscoveryItem.createManyAndReturn({
    data: [...unique.values()].map((item) => ({
      orgId: target.orgId,
      sourceId: target.sourceId,
      runId: target.runId,
      externalId: item.externalId,
      rawText: rawTextFor(item).slice(0, MAX_RAW_TEXT_LENGTH),
      author: item.author,
      postedAt: item.postedAt,
    })),
    skipDuplicates: true,
    select: { id: true },
  });

  return { itemsFound: unique.size, newRawItemIds: created.map((row) => row.id) };
}
