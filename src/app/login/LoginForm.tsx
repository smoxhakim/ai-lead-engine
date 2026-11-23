"use client";

import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

const inputClass =
  "mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-slate-500 focus:outline-none focus:ring-1 focus:ring-slate-500";
const buttonClass =
  "w-full rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-60";

export function LoginForm({
  callbackUrl,
  magicLinkEnabled,
  initialError,
}: {
  callbackUrl: string;
  magicLinkEnabled: boolean;
  initialError: string | null;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(initialError);
  const [pending, setPending] = useState(false);

  async function onCredentials(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    const result = await signIn("credentials", {
      email: String(form.get("email") ?? ""),
      password: String(form.get("password") ?? ""),
      redirect: false,
      callbackUrl,
    });
    setPending(false);
    if (!result || result.error) {
      setError("Invalid email or password.");
      return;
    }
    router.push(callbackUrl);
    router.refresh();
  }

  async function onMagicLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    await signIn("email", { email: String(form.get("email") ?? ""), callbackUrl });
    setPending(false);
  }

  return (
    <div className="mt-5 space-y-6">
      <form onSubmit={onCredentials} className="space-y-3">
        <label className="block text-sm font-medium">
          Email
          <input name="email" type="email" autoComplete="email" required className={inputClass} />
        </label>
        <label className="block text-sm font-medium">
          Password
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            required
            className={inputClass}
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}
        <button type="submit" disabled={pending} className={buttonClass}>
          {pending ? "Signing in…" : "Sign in"}
        </button>
      </form>

      {magicLinkEnabled && (
        <form onSubmit={onMagicLink} className="space-y-3 border-t border-slate-200 pt-5">
          <label className="block text-sm font-medium">
            Or email me a sign-in link
            <input name="email" type="email" autoComplete="email" required className={inputClass} />
          </label>
          <button type="submit" disabled={pending} className={buttonClass}>
            Send magic link
          </button>
        </form>
      )}
    </div>
  );
}
