import { z } from "zod";
import { db } from "@/lib/db";
import { checkRateLimit } from "@/lib/rateLimit";
import { verifyPassword } from "./password";

export const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(320),
  password: z.string().min(1).max(200),
});

export interface AuthorizedUser {
  id: string;
  email: string;
  name: string | null;
}

const MAX_ATTEMPTS = 10;
const WINDOW_SECONDS = 15 * 60;

/**
 * Auth.js credentials `authorize` implementation. Returns null for any failure
 * (unknown user, wrong password, invalid input, rate limited) so the login form
 * never reveals which part was wrong.
 */
export async function authorizeCredentials(
  raw: unknown,
  clientIp = "unknown",
): Promise<AuthorizedUser | null> {
  const parsed = credentialsSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { email, password } = parsed.data;

  const limit = await checkRateLimit(`login:${email}:${clientIp}`, MAX_ATTEMPTS, WINDOW_SECONDS);
  if (!limit.allowed) return null;

  const user = await db.user.findUnique({
    where: { email },
    select: { id: true, email: true, name: true, passwordHash: true },
  });
  const valid = await verifyPassword(password, user?.passwordHash);
  if (!user || !valid) return null;

  return { id: user.id, email: user.email, name: user.name };
}
