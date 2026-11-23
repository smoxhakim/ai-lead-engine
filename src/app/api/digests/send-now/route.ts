import { NextResponse } from "next/server";
import { requireApiContext } from "@/lib/auth/session";
import { sendDailyDigestForOrg } from "@/lib/digest/send";
import { ConfigError } from "@/lib/env";

// POST /api/digests/send-now — manual digest send for the caller's org (testing).
// Bypasses the once-per-20h guard; still sends nothing when there are no new leads.
export async function POST() {
  const auth = await requireApiContext("admin");
  if (!auth.ok) return auth.response;
  try {
    const results = await sendDailyDigestForOrg(auth.ctx.orgId, { force: true });
    return NextResponse.json({ results });
  } catch (error) {
    if (error instanceof ConfigError) {
      return NextResponse.json({ error: `Email is not configured (${error.missing.join(", ")})` }, { status: 503 });
    }
    throw error;
  }
}
