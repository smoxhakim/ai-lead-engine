import { vi } from "vitest";

/** Obviously fake credentials in the real formats — never a real bot. */
export const FAKE_BOT_TOKEN = "123456789:AAFakeTokenForTestsOnly_0123456789abcdef";
export const FAKE_CHAT_ID = "-1001234567890";

export function stubTelegramEnv(token: string = FAKE_BOT_TOKEN, chatId: string = FAKE_CHAT_ID) {
  vi.stubEnv("TELEGRAM_BOT_TOKEN", token);
  vi.stubEnv("TELEGRAM_CHAT_ID", chatId);
}

export function telegramOk(result: unknown) {
  return new Response(JSON.stringify({ ok: true, result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

export function telegramError(status: number, description: string, retryAfter?: number) {
  return new Response(
    JSON.stringify({
      ok: false,
      error_code: status,
      description,
      ...(retryAfter === undefined ? {} : { parameters: { retry_after: retryAfter } }),
    }),
    { status, headers: { "content-type": "application/json" } },
  );
}

/** The JSON body of the n-th mocked fetch call. */
export function fetchBody(call = 0): Record<string, unknown> {
  const init = vi.mocked(fetch).mock.calls[call]![1];
  return JSON.parse(String(init?.body)) as Record<string, unknown>;
}

export function fetchUrl(call = 0): string {
  return String(vi.mocked(fetch).mock.calls[call]![0]);
}
