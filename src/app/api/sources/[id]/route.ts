import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireApiContext } from "@/lib/auth/session";
import { updateSourceSchema, validateSourceConfig } from "@/lib/sources/config";

const notFound = () => NextResponse.json({ error: "Source not found" }, { status: 404 });

// PATCH /api/sources/:id — rename, enable/disable, or change config.
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireApiContext("admin");
  if (!auth.ok) return auth.response;
  if (!z.string().uuid().safeParse(params.id).success) return notFound();

  const body = updateSourceSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: body.error.flatten() }, { status: 400 });

  const existing = await auth.ctx.db.sourceConfig.findUnique({ where: { id: params.id } });
  if (!existing) return notFound();

  let config: Prisma.InputJsonValue | undefined;
  if (body.data.config) {
    const validated = validateSourceConfig(existing.type, body.data.config);
    if (!validated.ok) return NextResponse.json({ error: { config: validated.issues } }, { status: 400 });
    config = validated.config as Prisma.InputJsonValue;
  }

  const source = await auth.ctx.db.sourceConfig.update({
    where: { id: existing.id },
    data: { name: body.data.name, enabled: body.data.enabled, config },
  });
  return NextResponse.json({ source });
}

// DELETE /api/sources/:id — only for sources without leads (deleting would cascade
// to leads and their evidence); disable the source instead.
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireApiContext("admin");
  if (!auth.ok) return auth.response;
  if (!z.string().uuid().safeParse(params.id).success) return notFound();

  const existing = await auth.ctx.db.sourceConfig.findUnique({
    where: { id: params.id },
    select: { id: true, _count: { select: { leads: true } } },
  });
  if (!existing) return notFound();
  if (existing._count.leads > 0) {
    return NextResponse.json(
      { error: "This source has leads; disable it instead of deleting so lead evidence is kept" },
      { status: 409 },
    );
  }
  await auth.ctx.db.sourceConfig.delete({ where: { id: existing.id } });
  return new NextResponse(null, { status: 204 });
}
