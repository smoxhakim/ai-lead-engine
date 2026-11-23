import { NextResponse } from "next/server";
import { requireApiContext } from "@/lib/auth/session";

// GET /api/digests — digests sent for the caller's org (most recent first).
export async function GET() {
  const auth = await requireApiContext("member");
  if (!auth.ok) return auth.response;
  const digests = await auth.ctx.db.digestEmail.findMany({ orderBy: { sentAt: "desc" }, take: 50 });
  return NextResponse.json({ digests });
}
