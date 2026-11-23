import { afterEach, describe, expect, it, vi } from "vitest";
import { hasRole } from "@/lib/auth/roles";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { ConfigError, getInternalTaskSecret, getMagicLinkEnv } from "@/lib/env";

describe("hasRole", () => {
  it("follows owner > admin > member", () => {
    expect(hasRole("owner", "admin")).toBe(true);
    expect(hasRole("admin", "admin")).toBe(true);
    expect(hasRole("member", "admin")).toBe(false);
    expect(hasRole("admin", "owner")).toBe(false);
  });
});

describe("password hashing", () => {
  it("verifies the right password and rejects others", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(await verifyPassword("correct horse battery", hash)).toBe(true);
    expect(await verifyPassword("wrong password!!", hash)).toBe(false);
    expect(await verifyPassword("anything", null)).toBe(false);
  });

  it("refuses short passwords", async () => {
    await expect(hashPassword("short")).rejects.toThrow(/at least 12/);
  });
});

describe("env", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("disables magic link when Resend is not configured", () => {
    vi.stubEnv("RESEND_API_KEY", "");
    expect(getMagicLinkEnv()).toBeNull();
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("RESEND_FROM_EMAIL", "leads@example.test");
    expect(getMagicLinkEnv()).toEqual({ apiKey: "re_test", from: "leads@example.test" });
  });

  it("names the missing variable in ConfigError", () => {
    vi.stubEnv("INTERNAL_TASK_SECRET", "too-short");
    try {
      getInternalTaskSecret();
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect((error as ConfigError).missing).toEqual(["INTERNAL_TASK_SECRET"]);
    }
  });
});
