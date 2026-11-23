import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { verificationTokenAdapter } from "@/lib/auth/adapter";
import { authorizeCredentials } from "@/lib/auth/credentials";
import { ensureDefaultOrganization } from "@/lib/bootstrap";
import { db } from "@/lib/db";
import { createOrg, resetDatabase } from "../helpers/db";

const OWNER = { orgName: "Default Organization", ownerEmail: "Owner@Example.test", ownerPassword: "a-long-test-password" };

describe("default organization bootstrap", () => {
  beforeEach(resetDatabase);
  afterAll(() => db.$disconnect());

  it("creates one org and an owner, and is idempotent", async () => {
    const first = await ensureDefaultOrganization(db, OWNER);
    expect(first).toMatchObject({ createdOrg: true, createdOwner: true });

    const second = await ensureDefaultOrganization(db, OWNER);
    expect(second).toEqual({ ...first, createdOrg: false, createdOwner: false });

    expect(await db.organization.count()).toBe(1);
    const owner = await db.user.findUniqueOrThrow({ where: { email: "owner@example.test" } });
    expect(owner).toMatchObject({ role: "owner", orgId: first.orgId });
    expect(owner.passwordHash).not.toContain(OWNER.ownerPassword);
  });

  it("refuses to run against a database with several orgs", async () => {
    await createOrg("one");
    await createOrg("two");
    await expect(ensureDefaultOrganization(db, OWNER)).rejects.toThrow(/single default org/);
  });
});

describe("credentials sign-in", () => {
  beforeEach(async () => {
    await resetDatabase();
    await ensureDefaultOrganization(db, OWNER);
  });

  it("accepts the right password case-insensitively on email", async () => {
    const user = await authorizeCredentials({ email: " OWNER@example.test ", password: OWNER.ownerPassword });
    expect(user).toMatchObject({ email: "owner@example.test" });
  });

  it("rejects wrong passwords, unknown users and malformed input", async () => {
    expect(await authorizeCredentials({ email: "owner@example.test", password: "nope-nope-nope" })).toBeNull();
    expect(await authorizeCredentials({ email: "nobody@example.test", password: OWNER.ownerPassword })).toBeNull();
    expect(await authorizeCredentials({ email: "not-an-email", password: "x" })).toBeNull();
    expect(await authorizeCredentials(undefined)).toBeNull();
  });
});

describe("magic-link adapter", () => {
  beforeEach(async () => {
    await resetDatabase();
    await ensureDefaultOrganization(db, OWNER);
  });

  it("issues single-use verification tokens and never self-registers users", async () => {
    const adapter = verificationTokenAdapter();
    const expires = new Date(Date.now() + 60_000);
    await adapter.createVerificationToken!({ identifier: "owner@example.test", token: "hashed", expires });

    const used = await adapter.useVerificationToken!({ identifier: "owner@example.test", token: "hashed" });
    expect(used?.identifier).toBe("owner@example.test");
    expect(await adapter.useVerificationToken!({ identifier: "owner@example.test", token: "hashed" })).toBeNull();

    expect(await adapter.getUserByEmail!("OWNER@example.test")).toMatchObject({ email: "owner@example.test" });
    expect(await adapter.getUserByEmail!("stranger@example.test")).toBeNull();
    await expect(
      adapter.createUser!({ id: "x", email: "stranger@example.test", emailVerified: null }),
    ).rejects.toThrow(/not supported/);
  });
});
