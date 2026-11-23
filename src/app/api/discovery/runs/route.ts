import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireApiContext } from "@/lib/auth/session";

const querySchema = z.object({
  source_id: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

// GET /api/discovery/runs — ScraperRun history (status incl. skipped + reason, counts).
export async function GET(req: NextRequest) {
  const auth = await requireApiContext("admin");
  if (!auth.ok) return auth.response;

  const parsed = querySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

  const runs = await auth.ctx.db.scraperRun.findMany({
    where: parsed.data.source_id ? { sourceId: parsed.data.source_id } : {},
    orderBy: { startedAt: "desc" },
    take: parsed.data.limit,
    include: { source: { select: { name: true, type: true } } },
  });
  return NextResponse.json({ runs });
}
