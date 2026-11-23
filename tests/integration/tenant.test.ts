import { Prisma } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { forOrg, TenantScopeError } from "@/lib/tenant";
import { createOrg, resetDatabase } from "../helpers/db";

async function seedOrgWithLead(name: string) {
  const org = await createOrg(name);
  const scoped = forOrg(org.id);
  const source = await scoped.sourceConfig.create({
    data: { orgId: org.id, type: "reddit", name: `${name} source`, config: {} },
  });
  const run = await scoped.scraperRun.create({ data: { orgId: org.id, sourceId: source.id } });
  const raw = await scoped.rawDiscoveryItem.create({
    data: { orgId: org.id, sourceId: source.id, runId: run.id, externalId: `https://example.test/${name}`, rawText: "text" },
  });
  const lead = await scoped.lead.create({
    data: {
      orgId: org.id,
      sourceId: source.id,
      rawItemId: raw.id,
      sourceUrl: raw.externalId,
      rawTextSnippet: "need junk hauled",
    },
  });
  return { org, source, lead };
}

describe("forOrg tenant isolation (real Postgres)", () => {
  beforeEach(resetDatabase);
  afterAll(() => db.$disconnect());

  it("injects org_id on create and only returns the caller's rows", async () => {
    const a = await seedOrgWithLead("a");
    const b = await seedOrgWithLead("b");

    expect(a.lead.orgId).toBe(a.org.id);
    const aLeads = await forOrg(a.org.id).lead.findMany();
    expect(aLeads.map((l) => l.id)).toEqual([a.lead.id]);
    expect(await forOrg(b.org.id).lead.count()).toBe(1);
    expect(await db.lead.count()).toBe(2);
  });

  it("cannot read, update or delete another org's rows by id", async () => {
    const a = await seedOrgWithLead("a");
    const b = await seedOrgWithLead("b");
    const scopedA = forOrg(a.org.id);

    expect(await scopedA.lead.findUnique({ where: { id: b.lead.id } })).toBeNull();
    expect(await scopedA.lead.findFirst({ where: { id: b.lead.id } })).toBeNull();

    await expect(
      scopedA.lead.update({ where: { id: b.lead.id }, data: { status: "won" } }),
    ).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect((await scopedA.lead.updateMany({ data: { status: "contacted" } })).count).toBe(1);
    expect((await scopedA.lead.deleteMany({})).count).toBe(1);

    const bLead = await db.lead.findUniqueOrThrow({ where: { id: b.lead.id } });
    expect(bLead.status).toBe("new");
  });

  it("refuses writes that target another org explicitly", async () => {
    const a = await seedOrgWithLead("a");
    const b = await seedOrgWithLead("b");
    await expect(
      forOrg(a.org.id).sourceConfig.create({
        data: { orgId: b.org.id, type: "reddit", name: "sneaky", config: {} },
      }),
    ).rejects.toBeInstanceOf(TenantScopeError);
  });

  it("scopes the organization record itself", async () => {
    const a = await seedOrgWithLead("a");
    const b = await seedOrgWithLead("b");
    const orgs = await forOrg(a.org.id).organization.findMany();
    expect(orgs.map((o) => o.id)).toEqual([a.org.id]);
    await expect(
      forOrg(a.org.id).organization.findUnique({ where: { id: b.org.id } }),
    ).rejects.toBeInstanceOf(TenantScopeError);
  });
});
