import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { requireApiContext } from "@/lib/auth/session";
import { isLiveAccessApproved } from "@/lib/sources/access";
import { createSourceSchema, validateSourceConfig } from "@/lib/sources/config";

// GET /api/sources — configured sources with live-access approval status.
export async function GET() {
  const auth = await requireApiContext("admin");
  if (!auth.ok) return auth.response;
  const sources = await auth.ctx.db.sourceConfig.findMany({ orderBy: { createdAt: "asc" } });
  return NextResponse.json({
    sources: sources.map((s) => ({ ...s, liveAccessApproved: isLiveAccessApproved(s.type) })),
  });
}

// POST /api/sources — add a Craigslist/Reddit source (config validated per type).
// Adding/enabling a source never grants live access; that needs the server-side approval flag.
export async function POST(req: NextRequest) {
  const auth = await requireApiContext("admin");
  if (!auth.ok) return auth.response;

  const body = createSourceSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: body.error.flatten() }, { status: 400 });
  const config = validateSourceConfig(body.data.type, body.data.config);
  if (!config.ok) return NextResponse.json({ error: { config: config.issues } }, { status: 400 });

  const source = await auth.ctx.db.sourceConfig.create({
    data: {
      orgId: auth.ctx.orgId,
      type: body.data.type,
      name: body.data.name,
      config: config.config as Prisma.InputJsonValue,
      enabled: body.data.enabled,
    },
  });
  return NextResponse.json({ source }, { status: 201 });
}
