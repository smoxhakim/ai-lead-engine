import { describe, expect, it, vi } from "vitest";
import { renderDailyDigest, type DigestLead } from "@/lib/digest/render";
import { createResendSender } from "@/lib/digest/send";
import { ConfigError } from "@/lib/env";

const lead = (overrides: Partial<DigestLead> = {}): DigestLead => ({
  id: "l1",
  sourceUrl: "https://www.reddit.com/r/test/comments/abc/example/",
  rawTextSnippet: "Need a couch hauled away",
  intentCategory: "furniture_removal",
  propertyType: "residential",
  locationText: "Somerville",
  aiConfidenceScore: 0.87,
  discoveredAt: new Date("2026-11-23T10:00:00Z"),
  source: { name: "r/test", type: "reddit" },
  ...overrides,
});

const render = (leads: DigestLead[]) =>
  renderDailyDigest({ orgName: "Acme Hauling", leads, dashboardUrl: "https://leads.example.test", date: new Date("2026-11-23T12:00:00Z") });

describe("renderDailyDigest", () => {
  it("summarizes leads with category, unverified location, confidence and a link", () => {
    const email = render([lead(), lead({ id: "l2" })]);
    expect(email.subject).toBe("2 new leads — Nov 23");
    expect(email.html).toContain('<a href="https://www.reddit.com/r/test/comments/abc/example/">View original post</a>');
    expect(email.html).toContain("Somerville (as written, not verified)");
    expect(email.html).toContain("87% AI confidence");
    expect(email.html).toContain('href="https://leads.example.test/leads?status=new"');
    expect(email.text).toContain("1. furniture removal · residential · Somerville (not verified) · 87%");
  });

  it("escapes untrusted post text", () => {
    const email = render([
      lead({ rawTextSnippet: `<script>alert("x")</script> & <img src=x onerror=1>`, locationText: `"><b>Q</b>`, source: { name: "<i>src</i>", type: "reddit" } }),
    ]);
    expect(email.html).not.toContain("<script>");
    expect(email.html).not.toContain("<img");
    expect(email.html).not.toContain("<b>Q</b>");
    expect(email.html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &lt;img src=x onerror=1&gt;");
    expect(email.html).toContain("&lt;i&gt;src&lt;/i&gt;");
  });

  it("labels sample data and never links it, nor non-http URLs", () => {
    const email = render([lead({ sourceUrl: "sample://reddit/r/x/1" }), lead({ id: "l3", sourceUrl: "javascript:alert(1)" })]);
    expect(email.subject).toBe("2 new leads — Nov 23 (includes 1 SAMPLE)");
    expect(email.html).toContain("SAMPLE DATA");
    expect(email.html).toContain("not real posts");
    expect(email.html).not.toContain('href="sample://');
    expect(email.html).not.toContain("javascript:");
    expect(email.text).toContain("[SAMPLE DATA]");
  });
});

describe("Resend sender (stubbed HTTP, no live calls)", () => {
  it("requires RESEND_API_KEY and RESEND_FROM_EMAIL", () => {
    vi.stubEnv("RESEND_API_KEY", "");
    expect(() => createResendSender()).toThrow(ConfigError);
  });

  it("posts the email to Resend's API", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    vi.stubEnv("RESEND_FROM_EMAIL", "Leads <leads@example.test>");
    const fetchMock = vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify({ id: "email_123" }), { status: 200, headers: { "content-type": "application/json" } }),
    );

    const result = await createResendSender()({ to: "owner@example.test", subject: "S", html: "<p>h</p>", text: "t" });

    expect(result).toEqual({ id: "email_123" });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe("https://api.resend.com/emails");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer re_test_key");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      from: "Leads <leads@example.test>",
      to: "owner@example.test",
      subject: "S",
      html: "<p>h</p>",
      text: "t",
    });
  });

  it("surfaces Resend errors", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    vi.stubEnv("RESEND_FROM_EMAIL", "leads@example.test");
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify({ name: "validation_error", message: "Invalid from", statusCode: 422 }), {
        status: 422,
        headers: { "content-type": "application/json" },
      }),
    );
    await expect(createResendSender()({ to: "a@b.test", subject: "s", html: "h", text: "t" })).rejects.toThrow(/Invalid from/);
  });
});
