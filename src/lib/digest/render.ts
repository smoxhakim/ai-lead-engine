import type { IntentCategory, PropertyType } from "@prisma/client";

export interface DigestLead {
  id: string;
  sourceUrl: string;
  rawTextSnippet: string;
  intentCategory: IntentCategory;
  propertyType: PropertyType;
  locationText: string | null;
  aiConfidenceScore: number;
  discoveredAt: Date;
  source: { name: string; type: string };
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

const SNIPPET_CHARS = 300;

/** Post text is untrusted — everything interpolated into HTML goes through this. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const isSample = (lead: DigestLead) => lead.sourceUrl.startsWith("sample://");
const isHttp = (url: string) => /^https?:\/\//i.test(url);
const label = (value: string) => value.replace(/_/g, " ");
const snippet = (text: string) => (text.length > SNIPPET_CHARS ? `${text.slice(0, SNIPPET_CHARS).trimEnd()}…` : text);

export function renderDailyDigest(input: {
  orgName: string;
  leads: DigestLead[];
  dashboardUrl: string;
  date: Date;
}): RenderedEmail {
  const { leads, dashboardUrl } = input;
  const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(input.date);
  const sampleCount = leads.filter(isSample).length;
  const subject =
    `${leads.length} new lead${leads.length === 1 ? "" : "s"} — ${day}` +
    (sampleCount ? ` (includes ${sampleCount} SAMPLE)` : "");

  const sampleNotice = sampleCount
    ? "Items marked SAMPLE DATA come from hand-written test fixtures, not real posts."
    : "";

  const htmlRows = leads
    .map((lead) => {
      const meta = [
        label(lead.intentCategory),
        lead.propertyType,
        lead.locationText ? `${escapeHtml(lead.locationText)} (as written, not verified)` : null,
        `${Math.round(lead.aiConfidenceScore * 100)}% AI confidence`,
      ]
        .filter(Boolean)
        .join(" · ");
      const link = isSample(lead)
        ? `<span style="color:#92400e">Sample fixture — not a real post</span>`
        : isHttp(lead.sourceUrl)
          ? `<a href="${escapeHtml(lead.sourceUrl)}">View original post</a>`
          : "";
      return `<tr><td style="padding:12px 0;border-bottom:1px solid #e2e8f0">
${isSample(lead) ? '<div style="font-size:11px;font-weight:bold;color:#92400e">SAMPLE DATA</div>' : ""}
<div style="font-size:12px;color:#64748b">${escapeHtml(lead.source.name)} · ${meta}</div>
<div style="font-size:14px;white-space:pre-line;margin:4px 0">${escapeHtml(snippet(lead.rawTextSnippet))}</div>
<div style="font-size:12px">${link}</div>
</td></tr>`;
    })
    .join("\n");

  const html = `<!doctype html><html><body style="font-family:system-ui,sans-serif;color:#0f172a;max-width:640px;margin:0 auto">
<h1 style="font-size:18px">${escapeHtml(input.orgName)}: ${leads.length} new lead${leads.length === 1 ? "" : "s"}</h1>
${sampleNotice ? `<p style="color:#92400e;font-size:13px">${sampleNotice}</p>` : ""}
<table style="width:100%;border-collapse:collapse">${htmlRows}</table>
<p style="font-size:13px"><a href="${escapeHtml(dashboardUrl)}/leads?status=new">Open the lead dashboard</a></p>
<p style="font-size:11px;color:#64748b">Locations are copied from the post text and have not been verified. Reach out manually; this tool never contacts leads automatically.</p>
</body></html>`;

  const text = [
    `${input.orgName}: ${leads.length} new lead${leads.length === 1 ? "" : "s"} (${day})`,
    sampleNotice,
    "",
    ...leads.map((lead, i) =>
      [
        `${i + 1}. ${isSample(lead) ? "[SAMPLE DATA] " : ""}${label(lead.intentCategory)} · ${lead.propertyType}` +
          `${lead.locationText ? ` · ${lead.locationText} (not verified)` : ""} · ${Math.round(lead.aiConfidenceScore * 100)}%`,
        `   ${snippet(lead.rawTextSnippet).replace(/\s+/g, " ")}`,
        `   ${isSample(lead) ? "Sample fixture — not a real post" : isHttp(lead.sourceUrl) ? lead.sourceUrl : ""}`,
      ].join("\n"),
    ),
    "",
    `Dashboard: ${dashboardUrl}/leads?status=new`,
  ]
    .filter((line) => line !== undefined)
    .join("\n");

  return { subject, html, text };
}
