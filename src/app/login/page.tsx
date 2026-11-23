import { redirect } from "next/navigation";
import { isMagicLinkEnabled } from "@/lib/auth/options";
import { getOrgContext } from "@/lib/auth/session";
import { LoginForm } from "./LoginForm";

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: { callbackUrl?: string; error?: string; "check-email"?: string };
}) {
  if (await getOrgContext()) redirect("/leads");

  const callbackUrl =
    searchParams.callbackUrl?.startsWith("/") && !searchParams.callbackUrl.startsWith("//")
      ? searchParams.callbackUrl
      : "/leads";

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="text-lg font-semibold">AI Lead Engine</h1>
        <p className="mt-1 text-sm text-slate-500">Sign in to review discovered leads.</p>
        {searchParams["check-email"] ? (
          <p className="mt-4 rounded bg-emerald-50 p-3 text-sm text-emerald-800">
            Check your email for a sign-in link.
          </p>
        ) : (
          <LoginForm
            callbackUrl={callbackUrl}
            magicLinkEnabled={isMagicLinkEnabled()}
            initialError={searchParams.error ? "Sign-in failed. Check your details and try again." : null}
          />
        )}
      </div>
    </main>
  );
}
