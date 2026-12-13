/**
 * Minimal client for the official Telegram Bot API (https://core.telegram.org/bots/api),
 * plain HTTPS — no SDK, no webhooks.
 *
 * The bot token is part of every request URL, so it is a secret that must never reach
 * logs or error messages: errors raised here never include the URL, and any text that
 * could contain the token is passed through `redactSecret` first.
 */

export const TELEGRAM_API_BASE = "https://api.telegram.org";
/** Telegram's limit for one text message, counted after HTML entities are parsed. */
export const TELEGRAM_MESSAGE_LIMIT = 4096;
const REQUEST_TIMEOUT_MS = 10_000;

export class TelegramApiError extends Error {
  constructor(
    message: string,
    /** HTTP status, or null when the request never got a response (network/timeout). */
    readonly status: number | null,
    /** Seconds Telegram asked us to wait (HTTP 429), when given. */
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = "TelegramApiError";
  }
}

export function redactSecret(text: string, secret: string): string {
  return secret ? text.split(secret).join("[redacted]") : text;
}

interface TelegramEnvelope<T> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
  parameters?: { retry_after?: number };
}

export interface TelegramChat {
  id: number;
  type: string;
  title?: string;
  username?: string;
  first_name?: string;
  last_name?: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: { chat: TelegramChat };
  edited_message?: { chat: TelegramChat };
  channel_post?: { chat: TelegramChat };
  my_chat_member?: { chat: TelegramChat };
}

export interface TelegramBot {
  id: number;
  first_name: string;
  username?: string;
}

export type TelegramClient = ReturnType<typeof createTelegramClient>;

export function createTelegramClient(botToken: string, options: { timeoutMs?: number } = {}) {
  async function call<T>(method: string, body: Record<string, unknown> = {}): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${TELEGRAM_API_BASE}/bot${botToken}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new TelegramApiError(redactSecret(`Telegram ${method} request failed: ${reason}`, botToken).slice(0, 500), null);
    }

    let envelope: TelegramEnvelope<T> | null = null;
    try {
      envelope = (await response.json()) as TelegramEnvelope<T>;
    } catch {
      envelope = null;
    }
    if (!response.ok || !envelope?.ok) {
      const description = envelope?.description ?? `HTTP ${response.status}`;
      const retryAfter = envelope?.parameters?.retry_after;
      throw new TelegramApiError(
        redactSecret(`Telegram ${method} failed: ${description}`, botToken).slice(0, 500),
        response.status,
        typeof retryAfter === "number" ? retryAfter : null,
      );
    }
    return envelope.result as T;
  }

  return {
    /** Sends one HTML-formatted message (caller escapes untrusted text). */
    async sendMessage(chatId: string, html: string): Promise<{ messageId: number }> {
      const result = await call<{ message_id: number }>("sendMessage", {
        chat_id: chatId,
        text: html,
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
      });
      return { messageId: result.message_id };
    },
    getMe: () => call<TelegramBot>("getMe"),
    /** Recent updates (last 24h) — used once during setup to find the chat id. */
    getUpdates: () =>
      call<TelegramUpdate[]>("getUpdates", { allowed_updates: ["message", "channel_post", "my_chat_member"] }),
  };
}

/** Distinct chats seen in updates, for picking TELEGRAM_CHAT_ID during setup. */
export function chatsFromUpdates(updates: TelegramUpdate[]): { id: number; type: string; name: string }[] {
  const chats = new Map<number, { id: number; type: string; name: string }>();
  for (const update of updates) {
    const chat = (update.message ?? update.edited_message ?? update.channel_post ?? update.my_chat_member)?.chat;
    if (!chat || chats.has(chat.id)) continue;
    const name =
      chat.title ??
      ([chat.first_name, chat.last_name].filter(Boolean).join(" ") || (chat.username ? `@${chat.username}` : "(no name)"));
    chats.set(chat.id, { id: chat.id, type: chat.type, name });
  }
  return [...chats.values()];
}
