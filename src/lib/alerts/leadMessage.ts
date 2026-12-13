import type { IntentCategory, PropertyType, SourceType } from "@prisma/client";
import { isHttpUrl, isSampleUrl } from "@/lib/leads";

/** The lead fields a Telegram alert shows. */
export interface LeadMessageInput {
  sourceUrl: string;
  rawTextSnippet: string;
  intentCategory: IntentCategory;
  propertyType: PropertyType;
  locationText: string | null;
  aiConfidenceScore: number;
  source: { name: string; type: SourceType };
}

const SUMMARY_MAX = 400;
const SOURCE_NAME_MAX = 100;
const LOCATION_MAX = 120;

const SOURCE_TYPE_LABEL: Record<SourceType, string> = {
  craigslist: "Craigslist",
  reddit: "Reddit",
  facebook_group: "Facebook group",
  nextdoor: "Nextdoor",
  gbusiness_directory: "Business directory",
  forum: "Forum",
};

/** Escapes text for Telegram's HTML parse mode (&, <, > and quotes are special). */
export function escapeTelegramHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Collapses whitespace and cuts at a word boundary near `max` characters. */
function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

function humanize(value: string): string {
  const words = value.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * One Telegram message for one lead: what it is, a short summary, the AI confidence
 * score, the source and a link to the original post. All post-derived text is
 * untrusted and escaped; sample leads are labeled and never linked.
 */
export function formatLeadMessage(lead: LeadMessageInput, summary?: string | null): string {
  const sample = isSampleUrl(lead.sourceUrl);
  const aiSummary = summary?.trim();
  const kind = [humanize(lead.intentCategory), lead.propertyType === "unknown" ? null : humanize(lead.propertyType)]
    .filter(Boolean)
    .join(" · ");
  const confidence = Math.round(Math.min(1, Math.max(0, lead.aiConfidenceScore)) * 100);
  const sourceType = SOURCE_TYPE_LABEL[lead.source.type] ?? humanize(lead.source.type);

  const lines: string[] = [];
  if (sample) lines.push("<b>[SAMPLE DATA — not a real post]</b>");
  lines.push(`<b>New lead</b> · ${escapeTelegramHtml(kind)}`, "");
  lines.push(
    aiSummary
      ? `<b>Summary:</b> ${escapeTelegramHtml(clip(aiSummary, SUMMARY_MAX))}`
      : `<b>Post:</b> ${escapeTelegramHtml(clip(lead.rawTextSnippet, SUMMARY_MAX) || "(no text)")}`,
    "",
  );
  lines.push(`<b>Score:</b> ${confidence}% AI confidence`);
  lines.push(`<b>Source:</b> ${escapeTelegramHtml(clip(lead.source.name, SOURCE_NAME_MAX))} (${escapeTelegramHtml(sourceType)})`);
  if (lead.locationText?.trim()) {
    lines.push(`<b>Location:</b> ${escapeTelegramHtml(clip(lead.locationText, LOCATION_MAX))} <i>(as written, not verified)</i>`);
  }
  if (!sample && isHttpUrl(lead.sourceUrl)) {
    lines.push(`<a href="${escapeTelegramHtml(lead.sourceUrl)}">Open the original post</a>`);
  } else {
    lines.push(sample ? "<i>No link: sample fixture, not a real post.</i>" : "<i>No link: the source URL is not a web address.</i>");
  }
  return lines.join("\n");
}
