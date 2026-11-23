import { NextRequest, NextResponse } from "next/server";
import { requireApiContext } from "@/lib/auth/session";
import { leadListQuerySchema, listLeads } from "@/lib/leads";

// GET /api/leads — org-scoped lead list with filters (status, category, property_type, source_id).
export async function GET(req: NextRequest) {
  const auth = await requireApiContext("member");
  if (!auth.ok) return auth.response;

  const parsed = leadListQuerySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  return NextResponse.json(await listLeads(auth.ctx.db, parsed.data));
}

// POST /api/leads — manual lead entry is Phase 3 (ARCHITECTURE.md > Phase 3 task 5).
export async function POST() {
  const auth = await requireApiContext("member");
  if (!auth.ok) return auth.response;
  return NextResponse.json({ error: "Manual lead entry is not available until Phase 3" }, { status: 501 });
}
