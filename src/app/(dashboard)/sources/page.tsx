import { redirect } from "next/navigation";
import { getOrgContext } from "@/lib/auth/session";
import { hasRole } from "@/lib/auth/roles";
import { isLiveAccessApproved, LIVE_ACCESS_FLAGS } from "@/lib/sources/access";
import { EXAMPLE_CONFIGS } from "@/lib/sources/config";
import { isSampleSource } from "@/lib/sources/registry";
import { AddSourceForm } from "./AddSourceForm";
import { RunDiscoveryButton } from "./RunDiscoveryButton";
import { SourceEnabledToggle } from "./SourceEnabledToggle";

export const dynamic = "force-dynamic";

const STATUS_STYLES: Record<string, string> = {
  success: "bg-emerald-100 text-emerald-800",
  partial: "bg-amber-100 text-amber-800",
  failed: "bg-red-100 text-red-800",
  skipped: "bg-slate-200 text-slate-700",
  running: "bg-blue-100 text-blue-800",
};

const fmt = (date: Date | null) =>
  date ? new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(date) : "—";

export default async function SourcesPage() {
  const ctx = await getOrgContext();
  if (!ctx) redirect("/login");
  if (!hasRole(ctx.role, "admin")) {
    return <p className="text-sm text-slate-600">Source configuration is available to org admins.</p>;
  }

  const [sources, runs] = await Promise.all([
    ctx.db.sourceConfig.findMany({ orderBy: { createdAt: "asc" } }),
    ctx.db.scraperRun.findMany({
      orderBy: { startedAt: "desc" },
      take: 20,
      include: { source: { select: { name: true } } },
    }),
  ]);

  return (
    <main className="space-y-8">
      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold">Sources</h1>
            <p className="text-sm text-slate-500">
              Live access to each platform stays off until its written approval is recorded server-side.
            </p>
          </div>
          <RunDiscoveryButton label="Run discovery now" />
        </div>

        <div className="mb-4 grid gap-2 sm:grid-cols-2">
          {Object.entries(LIVE_ACCESS_FLAGS).map(([type, flag]) => {
            const approved = isLiveAccessApproved(type as keyof typeof LIVE_ACCESS_FLAGS);
            return (
              <div key={type} className="rounded-md border border-slate-200 bg-white px-3 py-2 text-sm">
                <span className="font-medium capitalize">{type}</span> live access:{" "}
                {approved ? (
                  <span className="font-medium text-emerald-700">approved</span>
                ) : (
                  <span className="font-medium text-amber-700">
                    disabled — awaiting written platform approval (<code>{flag}</code>)
                  </span>
                )}
              </div>
            );
          })}
        </div>

        {sources.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-500">
            No sources configured yet.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2">Source</th>
                  <th className="px-3 py-2">Type</th>
                  <th className="px-3 py-2">Enabled</th>
                  <th className="px-3 py-2">Last successful fetch</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sources.map((source) => (
                  <tr key={source.id}>
                    <td className="px-3 py-2">
                      <div className="font-medium">{source.name}</div>
                      {isSampleSource(source.config) && (
                        <div className="text-xs text-amber-800">Sample data source — fixtures only, never fetched</div>
                      )}
                    </td>
                    <td className="px-3 py-2 capitalize">{source.type}</td>
                    <td className="px-3 py-2">
                      <SourceEnabledToggle sourceId={source.id} enabled={source.enabled} />
                    </td>
                    <td className="px-3 py-2 text-slate-500">{fmt(source.lastRunAt)}</td>
                    <td className="px-3 py-2 text-right">
                      <RunDiscoveryButton sourceId={source.id} label="Run" compact />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-base font-semibold">Recent runs</h2>
        {runs.length === 0 ? (
          <p className="text-sm text-slate-500">No runs yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2">Started</th>
                  <th className="px-3 py-2">Source</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Found / new</th>
                  <th className="px-3 py-2">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {runs.map((run) => (
                  <tr key={run.id} className="align-top">
                    <td className="whitespace-nowrap px-3 py-2 text-slate-500">{fmt(run.startedAt)}</td>
                    <td className="px-3 py-2">{run.source.name}</td>
                    <td className="px-3 py-2">
                      <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${STATUS_STYLES[run.status] ?? ""}`}>
                        {run.status}
                      </span>
                    </td>
                    <td className="px-3 py-2 tabular-nums">
                      {run.itemsFound} / {run.itemsNew}
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-600">{run.errorMessage ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-base font-semibold">Add source</h2>
        <AddSourceForm examples={EXAMPLE_CONFIGS} />
      </section>
    </main>
  );
}
