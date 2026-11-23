import { PrismaClient } from "@prisma/client";

// Prisma client singleton — avoids exhausting DB connections in dev (HMR)
// and on serverless cold starts.
//
// IMPORTANT: this is the *unscoped* client. Application code that reads or writes
// tenant data must go through `forOrg(orgId)` (src/lib/tenant.ts) so the org_id
// filter can never be forgotten at a call site. Direct `db` use is reserved for
// system-level work (auth lookups, bootstrap, cross-org background jobs that
// resolve the owning org first).

declare global {
  // eslint-disable-next-line no-var
  var __prisma: PrismaClient | undefined;
}

export const db =
  global.__prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  global.__prisma = db;
}
