import { describe, expect, it, vi } from "vitest";
import { formatLeadMessage, escapeTelegramHtml, type LeadMessageInput } from "@/lib/alerts/leadMessage";
import { chatsFromUpdates, createTelegramClient, TelegramApiError } from "@/lib/alerts/telegram";
import { ConfigError, getTelegramBotToken, getTelegramEnv } from "@/lib/env";
import { FAKE_BOT_TOKEN, FAKE_CHAT_ID, fetchBody, fetchUrl, stubTelegramEnv, telegramError, telegramOk } from "../helpers/telegram";

const lead = (overrides: Partial<LeadMessageInput> = {}): LeadMessageInput => ({
  sourceUrl: "https://www.reddit.com/r/boston/comments/abc123/need_couch_gone/",
  rawTextSnippet: "Moving out Saturday, need someone to haul away a couch and a mattress from Somerville.",
  intentCategory: "furniture_removal",
  propertyType: "residential",
  locationText: "Somerville",
  aiConfidenceScore: 0.87,
  source: { name: "r/boston", type: "reddit" },
  ...overrides,
});

describe("Telegram env", () => {
  it("is off (null) when neither variable is set", () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "");
    vi.stubEnv("TELEGRAM_CHAT_ID", "");
    expect(getTelegramEnv()).toBeNull();
  });

  it("returns trimmed values when both are valid", () => {
    stubTelegramEnv(` ${FAKE_BOT_TOKEN} `, ` ${FAKE_CHAT_ID} `);
    expect(getTelegramEnv()).toEqual({ botToken: FAKE_BOT_TOKEN, chatId: FAKE_CHAT_ID });
    stubTelegramEnv(FAKE_BOT_TOKEN, "@lead_alerts_channel");
    expect(getTelegramEnv()?.chatId).toBe("@lead_alerts_channel");
    stubTelegramEnv(FAKE_BOT_TOKEN, "123456789");
    expect(getTelegramEnv()?.chatId).toBe("123456789");
  });

  it("rejects a half or malformed setup, naming the variable but never echoing the value", () => {
    stubTelegramEnv(FAKE_BOT_TOKEN, "");
    expect(() => getTelegramEnv()).toThrow(ConfigError);
    try {
      getTelegramEnv();
    } catch (error) {
      expect((error as ConfigError).missing).toEqual(["TELEGRAM_CHAT_ID"]);
      expect((error as Error).message).not.toContain(FAKE_BOT_TOKEN);
    }

    const badToken = "not-a-token-AAFakeTokenForTestsOnly_0123456789";
    stubTelegramEnv(badToken, FAKE_CHAT_ID);
    try {
      getTelegramEnv();
      expect.unreachable();
    } catch (error) {
      expect((error as ConfigError).missing).toEqual(["TELEGRAM_BOT_TOKEN"]);
      expect((error as Error).message).not.toContain(badToken);
    }

    stubTelegramEnv(FAKE_BOT_TOKEN, "my group");
    expect(() => getTelegramEnv()).toThrow(/TELEGRAM_CHAT_ID/);
  });

  it("can read the token alone (for looking up the chat id)", () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", FAKE_BOT_TOKEN);
    vi.stubEnv("TELEGRAM_CHAT_ID", "");
    expect(getTelegramBotToken()).toBe(FAKE_BOT_TOKEN);
  });
});

describe("formatLeadMessage", () => {
  it("shows the summary, score, source and a link to the post", () => {
    const text = formatLeadMessage(lead(), "Needs a couch and mattress hauled from a Somerville apartment on Saturday.");
    expect(text).toContain("<b>New lead</b> · Furniture removal · Residential");
    expect(text).toContain("<b>Summary:</b> Needs a couch and mattress hauled from a Somerville apartment on Saturday.");
    expect(text).toContain("<b>Score:</b> 87% AI confidence");
    expect(text).toContain("<b>Source:</b> r/boston (Reddit)");
    expect(text).toContain("<b>Location:</b> Somerville <i>(as written, not verified)</i>");
    expect(text).toContain('<a href="https://www.reddit.com/r/boston/comments/abc123/need_couch_gone/">Open the original post</a>');
    expect(text).not.toContain("SAMPLE");
  });

  it("falls back to the post text when there is no AI summary, and omits unknowns", () => {
    const text = formatLeadMessage(lead({ propertyType: "unknown", locationText: null }), "  ");
    expect(text).toContain("<b>Post:</b> Moving out Saturday, need someone to haul away a couch");
    expect(text).not.toContain("Summary:");
    expect(text).not.toContain("Location:");
    expect(text).toContain("<b>New lead</b> · Furniture removal\n");
  });

  it("escapes untrusted post text, names and URLs", () => {
    const text = formatLeadMessage(
      lead({
        source: { name: "<b>r/x</b>", type: "reddit" },
        locationText: `"><i>Q</i>`,
        sourceUrl: "https://www.reddit.com/r/boston/comments/a?x=1&y=<2>",
      }),
      `<script>alert("x")</script> & <a href="https://evil.test">click</a>`,
    );
    expect(text).not.toContain("<script>");
    expect(text).not.toContain("evil.test\">");
    expect(text).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &lt;a href=&quot;https://evil.test&quot;&gt;click&lt;/a&gt;");
    expect(text).toContain("&lt;b&gt;r/x&lt;/b&gt; (Reddit)");
    expect(text).toContain('href="https://www.reddit.com/r/boston/comments/a?x=1&amp;y=&lt;2&gt;"');
    expect(escapeTelegramHtml(`a&b<c>"d"`)).toBe("a&amp;b&lt;c&gt;&quot;d&quot;");
  });

  it("labels sample leads and never links them, nor non-web URLs", () => {
    const sample = formatLeadMessage(lead({ sourceUrl: "sample://reddit/r/boston/sample01" }), "Summary");
    expect(sample).toContain("[SAMPLE DATA — not a real post]");
    expect(sample).not.toContain("<a ");
    expect(sample).toContain("No link: sample fixture");
    const weird = formatLeadMessage(lead({ sourceUrl: "javascript:alert(1)" }), "Summary");
    expect(weird).not.toContain("<a ");
    expect(weird).not.toContain("javascript:");
  });

  it("keeps long text short", () => {
    const text = formatLeadMessage(lead(), "word ".repeat(500));
    const summaryLine = text.split("\n").find((line) => line.startsWith("<b>Summary:</b>"))!;
    expect(summaryLine.length).toBeLessThan(430);
    expect(summaryLine.endsWith("…")).toBe(true);
    expect(text.length).toBeLessThan(1500);
  });

  it("clamps the score to 0–100%", () => {
    expect(formatLeadMessage(lead({ aiConfidenceScore: 1.4 }))).toContain("100% AI confidence");
    expect(formatLeadMessage(lead({ aiConfidenceScore: 0.504 }))).toContain("50% AI confidence");
  });
});

describe("Telegram client (fetch mocked, no live calls)", () => {
  it("sends an HTML message to the chat through the official Bot API", async () => {
    vi.mocked(fetch).mockResolvedValue(telegramOk({ message_id: 42 }));
    const result = await createTelegramClient(FAKE_BOT_TOKEN).sendMessage(FAKE_CHAT_ID, "<b>hi</b>");
    expect(result).toEqual({ messageId: 42 });
    expect(fetchUrl()).toBe(`https://api.telegram.org/bot${FAKE_BOT_TOKEN}/sendMessage`);
    expect(vi.mocked(fetch).mock.calls[0]![1]).toMatchObject({ method: "POST", redirect: "error" });
    expect(fetchBody()).toEqual({
      chat_id: FAKE_CHAT_ID,
      text: "<b>hi</b>",
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    });
  });

  it("surfaces Telegram errors with status and retry hint, never the token", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(telegramError(400, "Bad Request: chat not found"));
    const client = createTelegramClient(FAKE_BOT_TOKEN);
    const error = await client.sendMessage(FAKE_CHAT_ID, "x").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TelegramApiError);
    expect(error).toMatchObject({ status: 400, message: "Telegram sendMessage failed: Bad Request: chat not found" });

    vi.mocked(fetch).mockResolvedValueOnce(telegramError(429, "Too Many Requests: retry after 7", 7));
    await expect(client.sendMessage(FAKE_CHAT_ID, "x")).rejects.toMatchObject({ status: 429, retryAfterSeconds: 7 });

    vi.mocked(fetch).mockResolvedValueOnce(new Response("<html>Bad Gateway</html>", { status: 502 }));
    await expect(client.sendMessage(FAKE_CHAT_ID, "x")).rejects.toThrow("Telegram sendMessage failed: HTTP 502");
  });

  it("redacts the token from network errors that echo the request URL", async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError(`request to https://api.telegram.org/bot${FAKE_BOT_TOKEN}/sendMessage failed`));
    const error = (await createTelegramClient(FAKE_BOT_TOKEN).sendMessage(FAKE_CHAT_ID, "x").catch((e: unknown) => e)) as TelegramApiError;
    expect(error).toBeInstanceOf(TelegramApiError);
    expect(error.status).toBeNull();
    expect(error.message).not.toContain(FAKE_BOT_TOKEN);
    expect(error.message).toContain("bot[redacted]/sendMessage");
  });

  it("lists distinct chats from updates (setup helper)", () => {
    expect(
      chatsFromUpdates([
        { update_id: 1, message: { chat: { id: 111, type: "private", first_name: "Sam", last_name: "Lee" } } },
        { update_id: 2, message: { chat: { id: 111, type: "private", first_name: "Sam" } } },
        { update_id: 3, my_chat_member: { chat: { id: -1009, type: "supergroup", title: "Lead alerts" } } },
        { update_id: 4, channel_post: { chat: { id: -1008, type: "channel", username: "leadfeed" } } },
        { update_id: 5 },
      ]),
    ).toEqual([
      { id: 111, type: "private", name: "Sam Lee" },
      { id: -1009, type: "supergroup", name: "Lead alerts" },
      { id: -1008, type: "channel", name: "@leadfeed" },
    ]);
  });
});
