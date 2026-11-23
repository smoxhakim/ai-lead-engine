"use client";

import type { LeadStatus } from "@prisma/client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

// Phase 1 status set (PRD Phase 1 item 6). A lead already in another status keeps it visible.
const OPTIONS: LeadStatus[] = ["new", "contacted", "won", "lost", "not_relevant"];

export function StatusSelect({ leadId, status }: { leadId: string; status: LeadStatus }) {
  const router = useRouter();
  const [value, setValue] = useState<LeadStatus>(status);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const options = OPTIONS.includes(value) ? OPTIONS : [value, ...OPTIONS];

  async function onChange(next: LeadStatus) {
    const previous = value;
    setValue(next);
    setError(null);
    const response = await fetch(`/api/leads/${leadId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: next }),
    });
    if (!response.ok) {
      setValue(previous);
      setError("Update failed");
      return;
    }
    startTransition(() => router.refresh());
  }

  return (
    <div>
      <select
        aria-label="Lead status"
        value={value}
        disabled={pending}
        onChange={(e) => onChange(e.target.value as LeadStatus)}
        className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm capitalize"
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {option.replace(/_/g, " ")}
          </option>
        ))}
      </select>
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  );
}
