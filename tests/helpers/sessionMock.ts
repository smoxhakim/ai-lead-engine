import type { UserRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { hasRole } from "@/lib/auth/roles";
import { forOrg } from "@/lib/tenant";

/**
 * Stand-in for "@/lib/auth/session" in route tests:
 *   vi.mock("@/lib/auth/session", () => import("../helpers/sessionMock"));
 * Set `session.orgId` / `session.role` per test. Role checks use the real hasRole().
 */
export const session: { orgId: string | null; role: UserRole } = { orgId: null, role: "owner" };

export async function requireApiContext(minRole: UserRole = "member") {
  if (!session.orgId) {
    return { ok: false as const, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  if (!hasRole(session.role, minRole)) {
    return { ok: false as const, response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return {
    ok: true as const,
    ctx: { orgId: session.orgId, role: session.role, userId: "test-user", email: "t@example.test", name: null, db: forOrg(session.orgId) },
  };
}

export async function getOrgContext() {
  const result = await requireApiContext("member");
  return result.ok ? result.ctx : null;
}
