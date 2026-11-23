import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { getOrgContext } from "@/lib/auth/session";
import { SignOutButton } from "@/components/SignOutButton";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const ctx = await getOrgContext();
  if (!ctx) redirect("/login");

  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3">
          <nav className="flex items-center gap-5 text-sm">
            <span className="font-semibold">AI Lead Engine</span>
            <Link href="/leads" className="text-slate-600 hover:text-slate-900">
              Leads
            </Link>
            <Link href="/sources" className="text-slate-600 hover:text-slate-900">
              Sources
            </Link>
          </nav>
          <div className="flex items-center gap-3 text-sm text-slate-500">
            <span className="hidden sm:inline">
              {ctx.email} · {ctx.role}
            </span>
            <SignOutButton />
          </div>
        </div>
      </header>
      <div className="mx-auto max-w-7xl px-4 py-6">{children}</div>
    </div>
  );
}
