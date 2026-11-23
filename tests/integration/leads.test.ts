import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { leadListQuerySchema, listLeads, updateLeadStatus } from "@/lib/leads";
import { forOrg } from "@/lib/tenant";
import { createLead, createOrg, createSource, resetDatabase } from "../helpers/db";

// Session guard mocked per test: the route handlers' own validation/scoping runs for real.
const session = vi.hoisted(() => ({ orgId: null as string | null, role: "member" as "member" | "admin" | "owner" }));
vi.mock("@/lib/auth/session", async () => {
  const { NextResponse } = await import("next/server");
  const { forOrg: scoped } = await import("@/lib/tenant");
  return {
    requireApiContext: async () =>
      session.orgId
        ? { ok: true, ctx: { orgId: session.orgId, role: session.role, userId: "u", email: "e", name: null, db: scoped(session.orgId) } }
        : { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) },
  };
});

const { GET } = await import("@/app/api/leads/route");
const { PATCH } = await import("@/app/api/leads/[id]/route");

const q = (input: Record<string, string> = {}) => leadListQuerySchema.parse(input);

async function seed() {
  const orgA = await createOrg("a");
  const orgB = await createOrg("b");
  const srcA = await createSource(orgA.id, { name: "SAMPLE A", config: { site: "boston", category: "hss", sampleData: true } });
  const srcA2 = await createSource(orgA.id, { type: "reddit", name: "SAMPLE A2", config: { subreddit: "x", sampleData: true } });
  const srcB = await createSource(orgB.id);
  const now = Date.now();
  const canonical = await createLead(orgA.id, srcA.id, { discoveredAt: new Date(now - 1000) });
  const contacted = await createLead(orgA.id, srcA.id, { status: "contacted", intentCategory: "cleanout", discoveredAt: new Date(now - 2000) });
  const commercial = await createLead(orgA.id, srcA2.id, { propertyType: "commercial", discoveredAt: new Date(now - 3000) });
  const group = await db.duplicateGroup.create({ data: { orgId: orgA.id, canonicalLeadId: canonical.id, matchMethod: "near_text" } });
  const duplicate = await createLead(orgA.id, srcA2.id, { dedupeGroupId: group.id, discoveredAt: new Date(now) });
  const foreign = await createLead(orgB.id, srcB.id);
  return { orgA, orgB, srcA2, canonical, contacted, commercial, duplicate, foreign };
}

describe("lead list & status (sample data)", () => {
  beforeEach(async () => {
    await resetDatabase();
    session.orgId = null;
  });
  afterAll(() => db.$disconnect());

  it("lists only the org's canonical leads, newest first, with duplicate counts", async () => {
    const s = await seed();
    const { leads, total } = await listLeads(forOrg(s.orgA.id), q());
    expect(total).toBe(3);
    expect(leads.map((l) => l.id)).toEqual([s.canonical.id, s.contacted.id, s.commercial.id]);
    expect(leads[0]!.canonicalOf?._count.members).toBe(1);
    expect(leads[0]!.source.name).toBe("SAMPLE A");
  });

  it("filters by status, category, property type and source, and can include duplicates", async () => {
    const s = await seed();
    const orgDb = forOrg(s.orgA.id);
    const ids = async (input: Record<string, string>) => (await listLeads(orgDb, q(input))).leads.map((l) => l.id);
    expect(await ids({ status: "contacted" })).toEqual([s.contacted.id]);
    expect(await ids({ category: "cleanout" })).toEqual([s.contacted.id]);
    expect(await ids({ property_type: "commercial" })).toEqual([s.commercial.id]);
    expect(await ids({ source_id: s.srcA2.id })).toEqual([s.commercial.id]);
    expect(await ids({ show_duplicates: "1" })).toEqual([s.duplicate.id, s.canonical.id, s.contacted.id, s.commercial.id]);
    expect(await ids({ status: "all", category: "" })).toHaveLength(3);
  });

  it("paginates 50 per page", async () => {
    const org = await createOrg("big");
    const src = await createSource(org.id);
    for (let i = 0; i < 55; i++) await createLead(org.id, src.id, { discoveredAt: new Date(Date.UTC(2026, 10, 1, 0, i)) });
    const page2 = await listLeads(forOrg(org.id), q({ page: "2" }));
    expect(page2).toMatchObject({ total: 55, page: 2, pageSize: 50 });
    expect(page2.leads).toHaveLength(5);
  });

  it("updates status only within the caller's org", async () => {
    const s = await seed();
    expect(await updateLeadStatus(forOrg(s.orgA.id), s.canonical.id, "won")).toMatchObject({ status: "won" });
    expect(await updateLeadStatus(forOrg(s.orgA.id), s.foreign.id, "won")).toBeNull();
    expect((await db.lead.findUniqueOrThrow({ where: { id: s.foreign.id } })).status).toBe("new");
  });
});

describe("GET /api/leads and PATCH /api/leads/:id", () => {
  beforeEach(async () => {
    await resetDatabase();
    session.orgId = null;
  });

  const get = (qs = "") => GET(new NextRequest(`http://localhost/api/leads${qs}`));
  const patch = (id: string, body: unknown) =>
    PATCH(new NextRequest(`http://localhost/api/leads/${id}`, { method: "PATCH", body: JSON.stringify(body) }), {
      params: { id },
    });

  it("requires a session", async () => {
    expect((await get()).status).toBe(401);
    expect((await patch("00000000-0000-0000-0000-000000000000", { status: "won" })).status).toBe(401);
  });

  it("validates filters and returns org-scoped results", async () => {
    const s = await seed();
    session.orgId = s.orgA.id;
    expect((await get("?status=bogus")).status).toBe(400);
    const res = await get("?status=contacted");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.leads.map((l: { id: string }) => l.id)).toEqual([s.contacted.id]);
  });

  it("validates the status body strictly and hides other orgs' leads", async () => {
    const s = await seed();
    session.orgId = s.orgA.id;
    expect((await patch(s.canonical.id, { status: "archived" })).status).toBe(400);
    expect((await patch(s.canonical.id, { status: "won", orgId: s.orgB.id })).status).toBe(400);
    expect((await patch("not-a-uuid", { status: "won" })).status).toBe(404);
    expect((await patch(s.foreign.id, { status: "won" })).status).toBe(404);

    const ok = await patch(s.canonical.id, { status: "not_relevant" });
    expect(ok.status).toBe(200);
    expect((await ok.json()).lead.status).toBe("not_relevant");
    expect((await db.lead.findUniqueOrThrow({ where: { id: s.foreign.id } })).status).toBe("new");
  });
});
