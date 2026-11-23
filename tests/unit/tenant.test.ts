import { describe, expect, it } from "vitest";
import { scopeArgs, TenantScopeError } from "@/lib/tenant";

const ORG = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";

describe("scopeArgs", () => {
  it("ANDs the org filter into list queries without dropping caller filters", () => {
    expect(scopeArgs("Lead", "findMany", { where: { status: "new" }, take: 5 }, ORG)).toEqual({
      where: { AND: [{ status: "new" }, { orgId: ORG }] },
      take: 5,
    });
    expect(scopeArgs("Lead", "count", undefined, ORG)).toEqual({ where: { orgId: ORG } });
  });

  it("adds orgId to unique lookups", () => {
    expect(scopeArgs("Lead", "findUnique", { where: { id: "x" } }, ORG)).toEqual({
      where: { id: "x", orgId: ORG },
    });
  });

  it("rejects unique lookups that name another org", () => {
    expect(() => scopeArgs("Lead", "update", { where: { id: "x", orgId: OTHER }, data: {} }, ORG)).toThrow(
      TenantScopeError,
    );
  });

  it("injects orgId on create and createMany", () => {
    expect(scopeArgs("SourceConfig", "create", { data: { name: "a" } }, ORG)).toEqual({
      data: { name: "a", orgId: ORG },
    });
    expect(scopeArgs("RawDiscoveryItem", "createMany", { data: [{ a: 1 }, { a: 2 }] }, ORG)).toEqual({
      data: [
        { a: 1, orgId: ORG },
        { a: 2, orgId: ORG },
      ],
    });
  });

  it("rejects creating rows for another org or via an organization relation", () => {
    expect(() => scopeArgs("Lead", "create", { data: { orgId: OTHER } }, ORG)).toThrow(TenantScopeError);
    expect(() =>
      scopeArgs("Lead", "create", { data: { organization: { connect: { id: ORG } } } }, ORG),
    ).toThrow(TenantScopeError);
  });

  it("rejects moving rows to another org on update", () => {
    expect(() =>
      scopeArgs("Lead", "updateMany", { where: {}, data: { orgId: OTHER } }, ORG),
    ).toThrow(TenantScopeError);
  });

  it("scopes upsert where/create and guards update", () => {
    expect(
      scopeArgs("User", "upsert", { where: { email: "a@b.c" }, create: { email: "a@b.c" }, update: {} }, ORG),
    ).toEqual({
      where: { email: "a@b.c", orgId: ORG },
      create: { email: "a@b.c", orgId: ORG },
      update: {},
    });
  });

  it("scopes the Organization model by its own id and forbids creating orgs", () => {
    expect(scopeArgs("Organization", "findUnique", { where: { id: ORG } }, ORG)).toEqual({
      where: { id: ORG },
    });
    expect(() => scopeArgs("Organization", "findUnique", { where: { id: OTHER } }, ORG)).toThrow(
      TenantScopeError,
    );
    expect(() => scopeArgs("Organization", "create", { data: { name: "x" } }, ORG)).toThrow(TenantScopeError);
  });

  it("leaves non-tenant models untouched", () => {
    const args = { where: { contentHash: "h" } };
    expect(scopeArgs("ClassificationCache", "findUnique", args, ORG)).toBe(args);
  });
});
