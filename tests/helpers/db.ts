import { db } from "@/lib/db";

/** Deletes all rows from every application table (test database only). */
export async function resetDatabase() {
  const url = process.env.DATABASE_URL ?? "";
  if (!url.includes("_test")) throw new Error(`Refusing to truncate non-test database: ${url}`);
  const tables = await db.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length === 0) return;
  const list = tables.map((t) => `"public"."${t.tablename}"`).join(", ");
  await db.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}

export async function createOrg(name: string) {
  return db.organization.create({ data: { name } });
}

export async function createSource(
  orgId: string,
  overrides: Partial<{ type: "craigslist" | "reddit" | "facebook_group"; name: string; config: object; enabled: boolean }> = {},
) {
  return db.sourceConfig.create({
    data: {
      orgId,
      type: overrides.type ?? "craigslist",
      name: overrides.name ?? "Test source",
      config: overrides.config ?? { site: "boston", category: "hss", query: "junk" },
      enabled: overrides.enabled ?? true,
    },
  });
}

let leadCounter = 0;
export async function createLead(
  orgId: string,
  sourceId: string,
  overrides: Partial<import("@prisma/client").Prisma.LeadUncheckedCreateInput> = {},
) {
  leadCounter += 1;
  return db.lead.create({
    data: {
      orgId,
      sourceId,
      sourceUrl: `sample://test/lead-${leadCounter}`,
      rawTextSnippet: `Sample lead ${leadCounter}: need junk hauled away`,
      intentCategory: "hauling",
      propertyType: "residential",
      aiConfidenceScore: 0.8,
      ...overrides,
    },
  });
}
