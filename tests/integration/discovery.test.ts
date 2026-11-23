import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { planDiscovery, planDiscoveryForAllOrgs, SourceNotFoundError } from "@/lib/discovery/plan";
import { forOrg } from "@/lib/tenant";
import { createLead, createOrg, createSource, resetDatabase } from "../helpers/db";
import { session } from "../helpers/sessionMock";

vi.mock("@/lib/auth/session", () => import("../helpers/sessionMock"));
vi.mock("@/lib/discovery/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/discovery/enqueue")>();
  return { ...actual, enqueueSourceRuns: vi.fn(actual.enqueueSourceRuns) };
});
const { enqueueSourceRuns } = await import("@/lib/discovery/enqueue");
const { POST: runDiscovery } = await import("@/app/api/discovery/run/route");
const { GET: listRuns } = await import("@/app/api/discovery/runs/route");
const sourcesApi = await import("@/app/api/sources/route");
const sourceApi = await import("@/app/api/sources/[id]/route");

async function seedSources(orgId: string) {
  return {
    craigslist: await createSource(orgId, { name: "CL household services" }),
    reddit: await createSource(orgId, { type: "reddit", name: "r/sampletown", config: { subreddit: "sampletown" } }),
    disabled: await createSource(orgId, { name: "Disabled CL", enabled: false }),
    sample: await createSource(orgId, { name: "SAMPLE", config: { site: "boston", category: "hss", sampleData: true } }),
    facebook: await createSource(orgId, { type: "facebook_group", name: "FB group", config: {} }),
  };
}

const post = (body: unknown) =>
  runDiscovery(new NextRequest("http://localhost/api/discovery/run", { method: "POST", body: JSON.stringify(body) }));

describe("discovery planning — ineligible sources are skipped and recorded", () => {
  beforeEach(async () => {
    await resetDatabase();
    vi.mocked(enqueueSourceRuns).mockClear();
    session.orgId = null;
    session.role = "owner";
  });
  afterAll(() => db.$disconnect());

  it("skips every source while no platform approval is set, recording why", async () => {
    const org = await createOrg("org");
    await seedSources(org.id);

    const plan = await planDiscovery(forOrg(org.id));

    expect(plan.eligible).toEqual([]);
    expect(Object.fromEntries(plan.skipped.map((s) => [s.sourceName, s.reason]))).toEqual({
      "CL household services": "live_access_not_approved",
      "r/sampletown": "live_access_not_approved",
      "Disabled CL": "source_disabled",
      SAMPLE: "sample_data_source",
      "FB group": "unsupported_source_type",
    });
    const runs = await db.scraperRun.findMany();
    expect(runs).toHaveLength(5);
    expect(runs.every((r) => r.status === "skipped" && r.finishedAt && r.errorMessage?.startsWith("Skipped:"))).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("only an enabled, approved, real source becomes eligible", async () => {
    vi.stubEnv("CRAIGSLIST_LIVE_ACCESS_APPROVED", "true");
    const org = await createOrg("org");
    const s = await seedSources(org.id);
    const plan = await planDiscovery(forOrg(org.id));
    expect(plan.eligible.map((e) => e.sourceId)).toEqual([s.craigslist.id]);
    expect(plan.skipped.map((x) => x.sourceId)).not.toContain(s.craigslist.id);
    expect(fetch).not.toHaveBeenCalled(); // planning never touches the network
  });

  it("cannot target another org's source, and the daily plan covers every org", async () => {
    const orgA = await createOrg("a");
    const orgB = await createOrg("b");
    const b = await seedSources(orgB.id);
    await seedSources(orgA.id);
    await expect(planDiscovery(forOrg(orgA.id), { sourceId: b.craigslist.id })).rejects.toBeInstanceOf(SourceNotFoundError);

    const daily = await planDiscoveryForAllOrgs();
    expect(daily).toMatchObject({ eligible: [] });
    expect(daily.skipped).toHaveLength(10);
    expect(await db.scraperRun.count({ where: { orgId: orgA.id, status: "skipped" } })).toBe(5);
    expect(await db.scraperRun.count({ where: { orgId: orgB.id, status: "skipped" } })).toBe(5);
  });
});

describe("POST /api/discovery/run", () => {
  beforeEach(async () => {
    await resetDatabase();
    vi.mocked(enqueueSourceRuns).mockClear();
    session.orgId = null;
    session.role = "owner";
  });

  it("requires an admin session and validates input", async () => {
    expect((await post({})).status).toBe(401);
    const org = await createOrg("org");
    session.orgId = org.id;
    session.role = "member";
    expect((await post({})).status).toBe(403);
    session.role = "admin";
    expect((await post({ sourceId: "nope" })).status).toBe(400);
    expect((await post({ sourceId: "00000000-0000-4000-8000-000000000000" })).status).toBe(404);
  });

  it("enqueues nothing and reports skips while sources await approval", async () => {
    const org = await createOrg("org");
    await seedSources(org.id);
    session.orgId = org.id;

    const res = await post({});
    expect(res.status).toBe(202);
    const body = await res.json();
    expect(body.enqueued).toEqual([]);
    expect(body.skipped).toHaveLength(5);
    expect(enqueueSourceRuns).toHaveBeenCalledWith([], "manual");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("enqueues only the eligible source when approved", async () => {
    vi.stubEnv("CRAIGSLIST_LIVE_ACCESS_APPROVED", "true");
    vi.mocked(enqueueSourceRuns).mockResolvedValueOnce({ batchId: "batch_test", sourceIds: [] });
    const org = await createOrg("org");
    const s = await seedSources(org.id);
    session.orgId = org.id;

    const res = await post({});
    expect(res.status).toBe(202);
    expect(enqueueSourceRuns).toHaveBeenCalledWith([s.craigslist.id], "manual");
    expect((await res.json()).enqueued).toEqual([{ sourceId: s.craigslist.id, sourceName: "CL household services" }]);
  });

  it("returns 503 (and starts nothing) when Trigger.dev is not configured", async () => {
    vi.stubEnv("CRAIGSLIST_LIVE_ACCESS_APPROVED", "true");
    vi.stubEnv("TRIGGER_SECRET_KEY", "");
    const org = await createOrg("org");
    const s = await seedSources(org.id);
    session.orgId = org.id;

    const res = await post({ sourceId: s.craigslist.id });
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toMatch(/TRIGGER_SECRET_KEY/);
    expect(body.notStarted).toEqual([{ sourceId: s.craigslist.id, sourceName: "CL household services" }]);
    expect(await db.scraperRun.count()).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("lists run history for the org only", async () => {
    const orgA = await createOrg("a");
    const orgB = await createOrg("b");
    await seedSources(orgA.id);
    await seedSources(orgB.id);
    await planDiscoveryForAllOrgs();
    session.orgId = orgA.id;
    const res = await listRuns(new NextRequest("http://localhost/api/discovery/runs"));
    const { runs } = await res.json();
    expect(runs).toHaveLength(5);
    expect(runs.every((r: { orgId: string; status: string }) => r.orgId === orgA.id && r.status === "skipped")).toBe(true);
  });
});

describe("sources API", () => {
  beforeEach(async () => {
    await resetDatabase();
    session.orgId = null;
    session.role = "owner";
  });

  const create = (body: unknown) =>
    sourcesApi.POST(new NextRequest("http://localhost/api/sources", { method: "POST", body: JSON.stringify(body) }));
  const patch = (id: string, body: unknown) =>
    sourceApi.PATCH(new NextRequest(`http://localhost/api/sources/${id}`, { method: "PATCH", body: JSON.stringify(body) }), {
      params: { id },
    });

  it("validates per-type config, defaults to disabled and reports approval status", async () => {
    const org = await createOrg("org");
    session.orgId = org.id;
    expect((await create({ type: "reddit", name: "x", config: { subreddit: "r/bad" } })).status).toBe(400);
    expect((await create({ type: "facebook_group", name: "x", config: {} })).status).toBe(400);
    expect((await create({ type: "reddit", name: "x", config: { subreddit: "boston", proxy: "http://p" } })).status).toBe(400);

    const res = await create({ type: "reddit", name: "r/boston", config: { subreddit: "boston" } });
    expect(res.status).toBe(201);
    const { source } = await res.json();
    expect(source).toMatchObject({ orgId: org.id, enabled: false });
    expect(source.config).toMatchObject({ subreddit: "boston", timeRange: "week" });

    const list = await (await sourcesApi.GET()).json();
    expect(list.sources[0]).toMatchObject({ id: source.id, liveAccessApproved: false });
  });

  it("enables/disables within the org only and refuses to delete sources with leads", async () => {
    const orgA = await createOrg("a");
    const orgB = await createOrg("b");
    const mine = await createSource(orgA.id, { enabled: false });
    const theirs = await createSource(orgB.id);
    await createLead(orgA.id, mine.id);
    session.orgId = orgA.id;

    expect((await (await patch(mine.id, { enabled: true })).json()).source.enabled).toBe(true);
    expect((await patch(theirs.id, { enabled: false })).status).toBe(404);
    expect((await patch(mine.id, { config: { site: "boston" } })).status).toBe(400);
    const del = await sourceApi.DELETE(new NextRequest(`http://localhost/api/sources/${mine.id}`), { params: { id: mine.id } });
    expect(del.status).toBe(409);
    session.role = "member";
    expect((await patch(mine.id, { enabled: false })).status).toBe(403);
  });
});
