import { tasks } from "@trigger.dev/sdk";
import { getTriggerEnv } from "@/lib/env";
import type { runSourceScraperTask } from "../../../trigger/discoveryTasks";

export const RUN_SOURCE_TASK_ID = "discovery.run-source";

export interface EnqueueResult {
  batchId: string | null;
  sourceIds: string[];
}

/**
 * Enqueues `discovery.run-source` for already-eligible sources (from planDiscovery).
 * One run per source at a time (concurrencyKey), and a short idempotency window
 * so a double-click on "Run discovery now" doesn't start two runs.
 */
export async function enqueueSourceRuns(sourceIds: string[], trigger: "manual" | "schedule"): Promise<EnqueueResult> {
  if (sourceIds.length === 0) return { batchId: null, sourceIds: [] };
  getTriggerEnv(); // throws ConfigError when TRIGGER_SECRET_KEY is missing
  const day = new Date().toISOString().slice(0, 10);

  const handle = await tasks.batchTrigger<typeof runSourceScraperTask>(
    RUN_SOURCE_TASK_ID,
    sourceIds.map((sourceId) => ({
      payload: { sourceId, trigger },
      options: {
        concurrencyKey: sourceId,
        idempotencyKey: trigger === "manual" ? `manual-run:${sourceId}` : `daily-run:${sourceId}:${day}`,
        idempotencyKeyTTL: trigger === "manual" ? "2m" : "20h",
        tags: [`source_${sourceId}`, trigger],
      },
    })),
  );
  return { batchId: handle.batchId, sourceIds };
}
