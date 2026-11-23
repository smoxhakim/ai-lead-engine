import "server-only";
import type { UserRole } from "@prisma/client";
import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { cache } from "react";
import { db } from "@/lib/db";
import { forOrg, type OrgDb } from "@/lib/tenant";
import { authOptions } from "./options";
import { hasRole } from "./roles";

export interface OrgContext {
  userId: string;
  orgId: string;
  role: UserRole;
  email: string;
  name: string | null;
  /** Org-scoped Prisma client — use this for all tenant data access. */
  db: OrgDb;
}

/**
 * Resolves the signed-in user's org and role from the database on every request
 * (not from the JWT), so role changes and removed users take effect immediately.
 * The org id always comes from here — never from client input.
 */
export const getOrgContext = cache(async (): Promise<OrgContext | null> => {
  const session = await getServerSession(authOptions);
  const userId = session?.user?.id;
  if (!userId) return null;

  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, orgId: true, role: true, email: true, name: true },
  });
  if (!user) return null;

  return {
    userId: user.id,
    orgId: user.orgId,
    role: user.role,
    email: user.email,
    name: user.name,
    db: forOrg(user.orgId),
  };
});

export type ApiAuthResult =
  | { ok: true; ctx: OrgContext }
  | { ok: false; response: NextResponse };

/** Route-handler guard: 401 when signed out, 403 when the role is insufficient. */
export async function requireApiContext(minRole: UserRole = "member"): Promise<ApiAuthResult> {
  const ctx = await getOrgContext();
  if (!ctx) {
    return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  if (!hasRole(ctx.role, minRole)) {
    return { ok: false, response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return { ok: true, ctx };
}
