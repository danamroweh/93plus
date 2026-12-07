import { isAdmin } from "@/lib/admin/session";
import { cleanBatch, placeOf, recordBatch } from "@/lib/analytics/server";
import { isBot } from "@/lib/analytics/source";
import { notify } from "@/lib/push";
import { allow, clientIp } from "@/lib/rate-limit";

/**
 * Visit counting: a batch of events from one visitor's page
 * (analytics/client.ts). Always answers 204 — a visitor's page never waits
 * on it or learns anything from it. Bots, the editor's own devices and
 * floods are dropped before anything is stored.
 */
const done = () => new Response(null, { status: 204 });

export async function POST(req: Request) {
  const ua = req.headers.get("user-agent") ?? "";
  if (isBot(ua)) return done();
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "";
  const origin = req.headers.get("origin");
  if (origin && host && new URL(origin).host !== host) return done();
  if (await isAdmin()) return done();
  if (!allow(`t:${await clientIp()}`, 120, 60_000)) return done();

  const text = await req.text();
  if (text.length > 20_000) return done();
  let batch;
  try {
    batch = cleanBatch(JSON.parse(text));
  } catch {
    return done();
  }
  if (!batch) return done();

  try {
    const alerts = await recordBatch(batch, { ua, place: placeOf(req.headers), host });
    for (const a of alerts) await notify(a.kind, a);
  } catch (err) {
    console.error("[track]", err);
  }
  return done();
}
