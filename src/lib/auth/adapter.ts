import { Prisma } from "@prisma/client";
import type { Adapter, AdapterUser } from "next-auth/adapters";
import { db } from "@/lib/db";

/**
 * Minimal Auth.js adapter that only supports what email magic-link sign-in needs
 * with JWT sessions: verification tokens + looking up *existing* users.
 *
 * Self sign-up is intentionally impossible: users belong to an organization and
 * are created by seeding/invites, never by the sign-in flow.
 */

function toAdapterUser(user: { id: string; email: string; name: string | null }): AdapterUser {
  return { id: user.id, email: user.email, name: user.name, emailVerified: null };
}

const userSelect = { id: true, email: true, name: true } as const;

function unsupported(method: string): never {
  throw new Error(`Auth adapter method "${method}" is not supported (JWT sessions, no OAuth)`);
}

export function verificationTokenAdapter(): Adapter {
  return {
    async createUser() {
      return unsupported("createUser");
    },
    async getUser(id) {
      const user = await db.user.findUnique({ where: { id }, select: userSelect });
      return user ? toAdapterUser(user) : null;
    },
    async getUserByEmail(email) {
      const user = await db.user.findUnique({
        where: { email: email.toLowerCase() },
        select: userSelect,
      });
      return user ? toAdapterUser(user) : null;
    },
    async getUserByAccount() {
      return null;
    },
    async updateUser(user) {
      // Called after magic-link verification to set emailVerified; we don't track it.
      const existing = await db.user.findUniqueOrThrow({ where: { id: user.id }, select: userSelect });
      return toAdapterUser(existing);
    },
    async linkAccount() {
      return unsupported("linkAccount");
    },
    async createSession() {
      return unsupported("createSession");
    },
    async getSessionAndUser() {
      return null;
    },
    async updateSession() {
      return null;
    },
    async deleteSession() {
      return null;
    },
    async createVerificationToken(token) {
      await db.verificationToken.create({ data: token });
      return token;
    },
    async useVerificationToken({ identifier, token }) {
      try {
        return await db.verificationToken.delete({
          where: { identifier_token: { identifier, token } },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
          return null; // already used or never existed
        }
        throw error;
      }
    },
  };
}
