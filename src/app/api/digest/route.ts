import { maybeSendDigest } from "@/lib/analytics/digest";

/**
 * Knocked every hour on Sundays by netlify/functions/weekly-digest.mjs. Sends
 * the week's summary once, from 18:00 Beirut time; any other knock does
 * nothing, so it needs no secret.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const sent = await maybeSendDigest();
  return Response.json({ sent }, { headers: { "Cache-Control": "no-store" } });
}
