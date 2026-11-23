"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function SourceEnabledToggle({ sourceId, enabled }: { sourceId: string; enabled: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState(enabled);
  const [pending, setPending] = useState(false);

  async function toggle() {
    setPending(true);
    const response = await fetch(`/api/sources/${sourceId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: !value }),
    });
    if (response.ok) setValue(!value);
    setPending(false);
    router.refresh();
  }

  return (
    <label className="inline-flex items-center gap-1.5">
      <input type="checkbox" checked={value} disabled={pending} onChange={toggle} />
      <span className="text-xs text-slate-600">{value ? "on" : "off"}</span>
    </label>
  );
}
