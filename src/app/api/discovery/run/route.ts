import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireApiContext } from "@/lib/auth/session";
import { enqueueSourceRuns } from "@/lib/discovery/enqueue";
import { planDiscovery, SourceNotFoundError } from "@/lib/discovery/plan";
import { ConfigError } from "@/lib/env";

const runRequestSchema = z
  .object({ sourceId: z.string().uuid().optional() }) // omit = all of the org's sources
  .strict();

/**
 * POST /api/discovery/run — "Run discovery now". Only sources that pass
 * evaluateSourceEligibility() are enqueued on Trigger.dev; every other source is
 * recorded as a `skipped` ScraperRun with its reason and is never fetched.
 */
export async function POST(req: NextRequest) {
  const auth = await requireApiContext("admin");
  if (!auth.ok) return auth.response;

  const parsed = runRequestSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  let plan;
  try {
    plan = await planDiscovery(auth.ctx.db, { sourceId: parsed.data.sourceId });
  } catch (error) {
    if (error instanceof SourceNotFoundError) return NextResponse.json({ error: "Source not found" }, { status: 404 });
    throw error;
  }
  const skipped = plan.skipped.map(({ sourceId, sourceName, reason, message }) => ({ sourceId, sourceName, reason, message }));
  const eligible = plan.eligible.map(({ sourceId, sourceName }) => ({ sourceId, sourceName }));

  try {
    const result = await enqueueSourceRuns(eligible.map((s) => s.sourceId), "manual");
    return NextResponse.json({ enqueued: eligible, batchId: result.batchId, skipped }, { status: 202 });
  } catch (error) {
    if (error instanceof ConfigError) {
      return NextResponse.json(
        { error: `Background jobs are not configured (${error.missing.join(", ")}); eligible sources were not started`, notStarted: eligible, skipped },
        { status: 503 },
      );
    }
    throw error;
  }
}
