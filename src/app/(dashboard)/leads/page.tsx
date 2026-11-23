import { IntentCategory, LeadStatus, PropertyType } from "@prisma/client";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getOrgContext } from "@/lib/auth/session";
import { isHttpUrl, isSampleUrl, label, leadListQuerySchema, listLeads, type LeadListItem } from "@/lib/leads";
import { StatusSelect } from "./StatusSelect";

export const dynamic = "force-dynamic";

const selectClass = "rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm";

function formatDate(date: Date | null) {
  if (!date) return "—";
  return new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function SampleBadge() {
  return (
    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-amber-800">
      Sample data
    </span>
  );
}

function LeadRow({ lead }: { lead: LeadListItem }) {
  const sample = isSampleUrl(lead.sourceUrl);
  const duplicates = lead.canonicalOf?._count.members ?? 0;
  const snippet = lead.rawTextSnippet;
  return (
    <tr className={`align-top ${sample ? "bg-amber-50/40" : ""}`}>
      <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-500">
        <div>{formatDate(lead.discoveredAt)}</div>
        {lead.postedAt && <div>posted {formatDate(lead.postedAt)}</div>}
      </td>
      <td className="px-3 py-3">
        <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
          {sample && <SampleBadge />}
          <span>
            {lead.source.name} · {lead.source.type}
          </span>
          {lead.dedupeGroupId && <span className="rounded bg-slate-100 px-1.5 py-0.5">duplicate</span>}
          {duplicates > 0 && (
            <span className="rounded bg-slate-100 px-1.5 py-0.5">
              +{duplicates} duplicate{duplicates > 1 ? "s" : ""}
            </span>
          )}
        </div>
        {snippet.length > 280 ? (
          <details className="text-sm">
            <summary className="cursor-pointer whitespace-pre-line">{snippet.slice(0, 280)}…</summary>
            <p className="mt-1 whitespace-pre-line">{snippet}</p>
          </details>
        ) : (
          <p className="whitespace-pre-line text-sm">{snippet}</p>
        )}
        <div className="mt-1 text-xs">
          {sample ? (
            <span className="text-amber-800">Sample fixture — not a real post</span>
          ) : isHttpUrl(lead.sourceUrl) ? (
            <a href={lead.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-blue-700 hover:underline">
              View original post ↗
            </a>
          ) : null}
        </div>
      </td>
      <td className="px-3 py-3 text-sm capitalize">{label(lead.intentCategory)}</td>
      <td className="px-3 py-3 text-sm capitalize">{lead.propertyType}</td>
      <td className="px-3 py-3 text-sm">
        {lead.locationText ? (
          <>
            {lead.locationText}
            <div className="text-xs text-slate-500">as written · not verified</div>
          </>
        ) : (
          <span className="text-slate-400">—</span>
        )}
      </td>
      <td className="px-3 py-3 text-sm tabular-nums">{Math.round(lead.aiConfidenceScore * 100)}%</td>
      <td className="px-3 py-3">
        <StatusSelect leadId={lead.id} status={lead.status} />
      </td>
    </tr>
  );
}

export default async function LeadsPage({ searchParams }: { searchParams: Record<string, string | undefined> }) {
  const ctx = await getOrgContext();
  if (!ctx) redirect("/login");

  const parsed = leadListQuerySchema.safeParse(searchParams);
  const query = parsed.success ? parsed.data : leadListQuerySchema.parse({});
  const { leads, total, page, pageSize } = await listLeads(ctx.db, query);
  const pages = Math.max(1, Math.ceil(total / pageSize));

  const pageHref = (target: number) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(searchParams)) if (value && key !== "page") params.set(key, value);
    params.set("page", String(target));
    return `/leads?${params.toString()}`;
  };

  return (
    <main>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Leads</h1>
          <p className="text-sm text-slate-500">
            {total} lead{total === 1 ? "" : "s"}
            {!query.show_duplicates && " (near-duplicates hidden)"}
          </p>
        </div>
        <form method="get" className="flex flex-wrap items-end gap-2 text-sm" aria-label="Filter leads">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-500">Status</span>
            <select name="status" defaultValue={query.status ?? ""} className={selectClass}>
              <option value="">All statuses</option>
              {Object.values(LeadStatus).map((s) => (
                <option key={s} value={s}>
                  {label(s)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-500">Category</span>
            <select name="category" defaultValue={query.category ?? ""} className={selectClass}>
              <option value="">All categories</option>
              {Object.values(IntentCategory).map((c) => (
                <option key={c} value={c}>
                  {label(c)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-500">Property</span>
            <select name="property_type" defaultValue={query.property_type ?? ""} className={selectClass}>
              <option value="">Any property</option>
              {Object.values(PropertyType).map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5 pb-1.5">
            <input type="checkbox" name="show_duplicates" value="1" defaultChecked={query.show_duplicates} />
            <span>Show duplicates</span>
          </label>
          <button type="submit" className="rounded-md bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-700">
            Apply
          </button>
          <Link href="/leads" className="px-1 py-1.5 text-slate-600 hover:underline">
            Reset
          </Link>
        </form>
      </div>

      {leads.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
          No leads match these filters. Leads appear after a discovery run finds and classifies posts.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="min-w-full divide-y divide-slate-200">
            <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2">Discovered</th>
                <th className="px-3 py-2">Post</th>
                <th className="px-3 py-2">Category</th>
                <th className="px-3 py-2">Property</th>
                <th className="px-3 py-2">Location</th>
                <th className="px-3 py-2">AI conf.</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {leads.map((lead) => (
                <LeadRow key={lead.id} lead={lead} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pages > 1 && (
        <nav className="mt-4 flex items-center justify-between text-sm" aria-label="Pagination">
          {page > 1 ? <Link href={pageHref(page - 1)} className="hover:underline">← Previous</Link> : <span />}
          <span className="text-slate-500">
            Page {page} of {pages}
          </span>
          {page < pages ? <Link href={pageHref(page + 1)} className="hover:underline">Next →</Link> : <span />}
        </nav>
      )}
    </main>
  );
}
