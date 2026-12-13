/**
 * Telegram setup helper (local, development). Reads TELEGRAM_* from .env and never
 * prints the bot token.
 *
 *   npm run telegram:chats   # shows the bot and the chats that have messaged it, so you
 *                            # can copy the right chat id into TELEGRAM_CHAT_ID
 *   npm run telegram:test    # sends one test message to TELEGRAM_CHAT_ID
 *
 * Touches no database and no lead source.
 */
import { chatsFromUpdates, createTelegramClient } from "../src/lib/alerts/telegram";
import { getTelegramBotToken, getTelegramEnv } from "../src/lib/env";

async function listChats() {
  const client = createTelegramClient(getTelegramBotToken());
  const bot = await client.getMe();
  console.log(`Bot: ${bot.username ? `@${bot.username}` : bot.first_name}`);
  const chats = chatsFromUpdates(await client.getUpdates());
  if (chats.length === 0) {
    console.log(
      "No chats found yet. Send any message to the bot (or add the bot to your group and post a message there), then run this again.",
    );
    return;
  }
  console.log("Chats that recently messaged the bot (id, type, name):");
  for (const chat of chats) console.log(`  ${chat.id}\t${chat.type}\t${chat.name}`);
  console.log("Put the id of the chat that should receive lead alerts in TELEGRAM_CHAT_ID.");
}

async function sendTest() {
  const env = getTelegramEnv();
  if (!env) throw new Error("Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in .env first.");
  await createTelegramClient(env.botToken).sendMessage(
    env.chatId,
    "<b>AI Lead Engine</b> — test message. New lead alerts will arrive in this chat.",
  );
  console.log("Test message sent. Check the Telegram chat.");
}

const command = process.argv[2];
const run = command === "chats" ? listChats : command === "test" ? sendTest : null;
if (!run) {
  console.error("Usage: tsx scripts/telegram.ts <chats|test>");
  process.exit(1);
}
run().catch((error: unknown) => {
  // Errors from the Telegram client and ConfigError never contain the token.
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
