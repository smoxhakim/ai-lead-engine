import type { UserRole } from "@prisma/client";

/** Org role hierarchy from ARCHITECTURE.md: owner > admin > member. */
const RANK: Record<UserRole, number> = { member: 1, admin: 2, owner: 3 };

export function hasRole(actual: UserRole, required: UserRole): boolean {
  return RANK[actual] >= RANK[required];
}
