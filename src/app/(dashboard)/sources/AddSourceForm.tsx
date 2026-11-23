"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

type SourceType = "craigslist" | "reddit";

export function AddSourceForm({ examples }: { examples: Record<SourceType, object> }) {
  const router = useRouter();
  const [type, setType] = useState<SourceType>("reddit");
  const [config, setConfig] = useState(JSON.stringify(examples.reddit, null, 2));
  const [errors, setErrors] = useState<string[]>([]);
  const [pending, setPending] = useState(false);

  function onTypeChange(next: SourceType) {
    setType(next);
    setConfig(JSON.stringify(examples[next], null, 2));
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    let parsedConfig: unknown;
    try {
      parsedConfig = JSON.parse(config);
    } catch {
      setErrors(["Config must be valid JSON"]);
      return;
    }
    setPending(true);
    const response = await fetch("/api/sources", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type,
        name: String(form.get("name") ?? ""),
        enabled: form.get("enabled") === "on",
        config: parsedConfig,
      }),
    });
    setPending(false);
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      const error = body.error ?? {};
      setErrors([
        ...(error.config ?? []),
        ...Object.entries(error.fieldErrors ?? {}).map(([field, messages]) => `${field}: ${(messages as string[]).join(", ")}`),
        ...(error.formErrors ?? []),
      ].filter(Boolean) as string[]);
      return;
    }
    setErrors([]);
    event.currentTarget?.reset();
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="max-w-xl space-y-3 rounded-lg border border-slate-200 bg-white p-4 text-sm">
      <div className="flex flex-wrap gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-slate-500">Type</span>
          <select
            value={type}
            onChange={(e) => onTypeChange(e.target.value as SourceType)}
            className="rounded-md border border-slate-300 px-2 py-1.5"
          >
            <option value="reddit">reddit</option>
            <option value="craigslist">craigslist</option>
          </select>
        </label>
        <label className="flex flex-1 flex-col gap-1">
          <span className="text-xs text-slate-500">Name</span>
          <input name="name" required maxLength={120} className="rounded-md border border-slate-300 px-2 py-1.5" />
        </label>
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-xs text-slate-500">Config (JSON, validated per source type)</span>
        <textarea
          value={config}
          onChange={(e) => setConfig(e.target.value)}
          rows={6}
          spellCheck={false}
          className="rounded-md border border-slate-300 px-2 py-1.5 font-mono text-xs"
        />
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" name="enabled" />
        <span>Enabled (live requests still require the platform approval flag)</span>
      </label>
      {errors.length > 0 && (
        <ul role="alert" className="list-disc pl-5 text-xs text-red-700">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-700 disabled:opacity-60"
      >
        Add source
      </button>
    </form>
  );
}
