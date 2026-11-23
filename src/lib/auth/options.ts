import "server-only";
import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import type { EmailConfig } from "next-auth/providers/email";
import { Resend } from "resend";
import { db } from "@/lib/db";
import { getMagicLinkEnv } from "@/lib/env";
import { verificationTokenAdapter } from "./adapter";
import { authorizeCredentials } from "./credentials";

function clientIpFrom(headers: Record<string, unknown> | undefined): string {
  const forwarded = headers?.["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length > 0) return forwarded.split(",")[0]!.trim();
  return "unknown";
}

function magicLinkProvider(config: { apiKey: string; from: string }): EmailConfig {
  const resend = new Resend(config.apiKey);
  return {
    id: "email",
    type: "email",
    name: "Email",
    server: {},
    from: config.from,
    maxAge: 15 * 60,
    options: {},
    async sendVerificationRequest({ identifier, url }) {
      const { error } = await resend.emails.send({
        from: config.from,
        to: identifier,
        subject: "Sign in to AI Lead Engine",
        text: `Sign in to AI Lead Engine:\n${url}\n\nThis link expires in 15 minutes. If you didn't request it, ignore this email.`,
        html: `<p>Sign in to AI Lead Engine:</p><p><a href="${url}">Sign in</a></p><p>This link expires in 15 minutes. If you didn't request it, ignore this email.</p>`,
      });
      if (error) throw new Error(`Magic link email failed: ${error.message}`);
    },
  };
}

export function isMagicLinkEnabled(): boolean {
  return getMagicLinkEnv() !== null;
}

function buildAuthOptions(): NextAuthOptions {
  const magicLink = getMagicLinkEnv();
  return {
    session: { strategy: "jwt", maxAge: 7 * 24 * 60 * 60 },
    pages: { signIn: "/login", verifyRequest: "/login?check-email=1", error: "/login" },
    // The adapter is only needed for magic-link verification tokens.
    adapter: magicLink ? verificationTokenAdapter() : undefined,
    providers: [
      CredentialsProvider({
        name: "Email and password",
        credentials: {
          email: { label: "Email", type: "email" },
          password: { label: "Password", type: "password" },
        },
        authorize: (credentials, req) =>
          authorizeCredentials(credentials, clientIpFrom(req?.headers as Record<string, unknown>)),
      }),
      ...(magicLink ? [magicLinkProvider(magicLink)] : []),
    ],
    callbacks: {
      async signIn({ user, account }) {
        // Magic links are only sent to / accepted for existing org members.
        if (account?.provider === "email") {
          const email = user.email?.toLowerCase();
          if (!email) return false;
          const existing = await db.user.findUnique({ where: { email }, select: { id: true } });
          return Boolean(existing);
        }
        return true;
      },
      async jwt({ token, user }) {
        if (user) token.sub = user.id;
        return token;
      },
      async session({ session, token }) {
        if (session.user && token.sub) session.user.id = token.sub;
        return session;
      },
    },
  };
}

export const authOptions: NextAuthOptions = buildAuthOptions();
