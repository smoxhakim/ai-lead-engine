import { z } from "zod";

/**
 * Server-side environment access. Each integration validates only the variables it
 * needs, lazily, so a missing OpenAI key doesn't stop the dashboard from booting —
 * but the integration that needs it fails loudly with a clear message.
 *
 * Never import this from a client component; none of these values are NEXT_PUBLIC_.
 */

export class ConfigError extends Error {
  constructor(
    public readonly integration: string,
    public readonly missing: string[],
  ) {
    super(`${integration} is not configured: missing or invalid ${missing.join(", ")}`);
    this.name = "ConfigError";
  }
}

function readEnv<T extends z.ZodRawShape>(integration: string, shape: T): z.infer<z.ZodObject<T>> {
  const parsed = z.object(shape).safeParse(process.env);
  if (!parsed.success) {
    throw new ConfigError(
      integration,
      [...new Set(parsed.error.issues.map((issue) => issue.path.join(".")))],
    );
  }
  return parsed.data;
}

const nonEmpty = z.string().trim().min(1);

export function getAuthEnv() {
  return readEnv("Auth.js", { NEXTAUTH_SECRET: z.string().min(32) });
}

/** Magic-link sign-in is enabled only when Resend is configured. */
export function getMagicLinkEnv(): { apiKey: string; from: string } | null {
  try {
    const env = readEnv("Resend (magic link)", {
      RESEND_API_KEY: nonEmpty,
      RESEND_FROM_EMAIL: nonEmpty,
    });
    return { apiKey: env.RESEND_API_KEY, from: env.RESEND_FROM_EMAIL };
  } catch (error) {
    if (error instanceof ConfigError) return null;
    throw error;
  }
}

/** Resend for the daily digest (required; throws ConfigError when missing). */
export function getResendEnv() {
  return readEnv("Resend", { RESEND_API_KEY: nonEmpty, RESEND_FROM_EMAIL: nonEmpty });
}

/** Public base URL of the dashboard, used for links in emails. */
export function getAppUrl(): string {
  return (process.env.APP_URL || process.env.NEXTAUTH_URL || "http://localhost:3000").replace(/\/+$/, "");
}

/** Upstash is optional in local dev; rate limiting is skipped (with a warning) when absent. */
export function getUpstashEnv(): { url: string; token: string } | null {
  try {
    const env = readEnv("Upstash Redis", {
      UPSTASH_REDIS_REST_URL: z.string().url(),
      UPSTASH_REDIS_REST_TOKEN: nonEmpty,
    });
    return { url: env.UPSTASH_REDIS_REST_URL, token: env.UPSTASH_REDIS_REST_TOKEN };
  } catch (error) {
    if (error instanceof ConfigError) return null;
    throw error;
  }
}

/**
 * Reddit Data API OAuth app credentials. The User-Agent must follow Reddit's required
 * format `<platform>:<app ID>:<version> (by /u/<username>)` — never a spoofed browser UA.
 */
export function getRedditEnv() {
  return readEnv("Reddit Data API", {
    REDDIT_CLIENT_ID: nonEmpty,
    REDDIT_CLIENT_SECRET: nonEmpty,
    REDDIT_USER_AGENT: z
      .string()
      .regex(/^[\w.-]+:[\w.-]+:v?[\w.-]+ \(by \/u\/[\w-]+\)$/, "format <platform>:<app id>:<version> (by /u/<user>)"),
  });
}

/**
 * Telegram Bot API token from @BotFather: `<bot id>:<secret>`. A secret — never log it.
 * Validation errors name the variable only, never its value.
 */
const telegramBotToken = z.string().trim().regex(/^\d{5,}:[A-Za-z0-9_-]{30,}$/, "a BotFather token <id>:<secret>");
/** A numeric chat id (groups are negative, e.g. -100…) or a public @channelusername. */
const telegramChatId = z.string().trim().regex(/^(-?\d{1,20}|@[A-Za-z][A-Za-z0-9_]{4,31})$/, "a numeric chat id or @channel");

/** Bot token alone (enough for `npm run telegram:chats`, which looks up the chat id). */
export function getTelegramBotToken(): string {
  return readEnv("Telegram", { TELEGRAM_BOT_TOKEN: telegramBotToken }).TELEGRAM_BOT_TOKEN;
}

/**
 * Telegram lead alerts. `null` when neither variable is set (alerts are off); throws
 * ConfigError when only one is set or a value is malformed.
 */
export function getTelegramEnv(): { botToken: string; chatId: string } | null {
  if (!process.env.TELEGRAM_BOT_TOKEN?.trim() && !process.env.TELEGRAM_CHAT_ID?.trim()) return null;
  const env = readEnv("Telegram", { TELEGRAM_BOT_TOKEN: telegramBotToken, TELEGRAM_CHAT_ID: telegramChatId });
  return { botToken: env.TELEGRAM_BOT_TOKEN, chatId: env.TELEGRAM_CHAT_ID };
}

/** Server-side Trigger.dev key used by Next.js route handlers to enqueue tasks. */
export function getTriggerEnv() {
  return readEnv("Trigger.dev", { TRIGGER_SECRET_KEY: z.string().regex(/^tr_(dev|stg|prod|prev)_/, "a tr_dev_/tr_prod_ secret key") });
}

export function getInternalTaskSecret(): string {
  return readEnv("Internal task auth", { INTERNAL_TASK_SECRET: z.string().min(32) })
    .INTERNAL_TASK_SECRET;
}
