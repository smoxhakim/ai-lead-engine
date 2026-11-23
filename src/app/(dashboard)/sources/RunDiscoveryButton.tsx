"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

interface RunResponse {
  enqueued?: Array<{ sourceName: string }>;
  notStarted?: Array<{ sourceName: string }>;
  skipped?: Array<{ sourceName: string; message: string }>;
  error?: unknown;
}

export function RunDiscoveryButton({ sourceId, label, compact = false }: { sourceId?: string; label: string; compact?: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ tone: "ok" | "warn" | "error"; lines: string[] } | null>(null);

  async function run() {
    setPending(true);
    setResult(null);
    const response = await fetch("/api/discovery/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sourceId ? { sourceId } : {}),
    });
    const body = (await response.json().catch(() => ({}))) as RunResponse;
    const lines: string[] = [];
    if (body.enqueued?.length) lines.push(`Started: ${body.enqueued.map((s) => s.sourceName).join(", ")}`);
    for (const s of body.skipped ?? []) lines.push(`${s.sourceName}: ${s.message}`);
    if (!response.ok) lines.unshift(typeof body.error === "string" ? body.error : `Request failed (${response.status})`);
    if (lines.length === 0) lines.push("No sources configured.");
    setResult({ tone: !response.ok ? "error" : body.enqueued?.length ? "ok" : "warn", lines });
    setPending(false);
    router.refresh();
  }

  const tone = { ok: "text-emerald-700", warn: "text-amber-700", error: "text-red-700" };
  return (
    <div className={compact ? "inline-block text-left" : ""}>
      <button
        type="button"
        onClick={run}
        disabled={pending}
        className={
          compact
            ? "rounded-md border border-slate-300 px-2 py-1 text-xs hover:bg-slate-100 disabled:opacity-60"
            : "rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-60"
        }
      >
        {pending ? "Running…" : label}
      </button>
      {result && (
        <ul role="status" className={`mt-2 max-w-md space-y-0.5 text-xs ${tone[result.tone]}`}>
          {result.lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
