import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireApiContext } from "@/lib/auth/session";
import { updateLeadSchema, updateLeadStatus } from "@/lib/leads";

// PATCH /api/leads/:id — update lead status (Phase 1). Assignment / property-type
// override listed in ARCHITECTURE.md arrive with the Phase 3 CRM work.
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireApiContext("member");
  if (!auth.ok) return auth.response;

  if (!z.string().uuid().safeParse(params.id).success) {
    return NextResponse.json({ error: "Lead not found" }, { status: 404 });
  }
  const body = updateLeadSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ error: body.error.flatten() }, { status: 400 });
  }

  const lead = await updateLeadStatus(auth.ctx.db, params.id, body.data.status);
  if (!lead) return NextResponse.json({ error: "Lead not found" }, { status: 404 });
  return NextResponse.json({ lead });
}
