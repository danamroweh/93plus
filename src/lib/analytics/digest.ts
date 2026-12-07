import { createJSON } from "@/lib/store";
import { notify } from "@/lib/push";
import { formatPrice } from "@/lib/utils";
import { beirutDate, insights } from "./server";

/**
 * The Sunday-evening summary: the week in one alert. Sent at most once a
 * week, and only from Sunday 18:00 Beirut time — so the scheduled trigger
 * (netlify/functions/weekly-digest.mjs) can knock as often as it likes.
 */

export async function weeklySummary() {
  const i = await insights(7);
  const lines = [`${i.visitors} visitors · ${i.buyers.orders} orders · ${formatPrice(i.buyers.cents)}`];
  const best = i.sources.find((s) => s.orders > 0) ?? i.sources[0];
  if (best) lines.push(`Top source: ${best.name.replace(/^Link: /, "")} (${best.orders ? `${best.orders} orders` : `${best.visits} visits`})`);
  const wanted = i.wanted.nothingFound[0]
    ? `“${i.wanted.nothingFound[0].q}” searched ${i.wanted.nothingFound[0].n}× with nothing found`
    : i.wanted.soldOut[0]
      ? `${i.wanted.soldOut[0].product} ${i.wanted.soldOut[0].size} (sold out, ${i.wanted.soldOut[0].n} taps)`
      : "";
  if (wanted) lines.push(`Most wanted: ${wanted}`);
  const drop = i.funnel.cart && i.funnel.checkout < i.funnel.cart ? `${i.funnel.cart} carts → ${i.funnel.checkout} checkouts → ${i.buyers.orders} orders` : "";
  if (drop) lines.push(drop);
  return { title: "📊 93+ this week", body: lines.join("\n"), url: "/admin#visitors-insights" };
}

/** Sends this week's summary if it's Sunday evening and it hasn't gone yet. */
export async function maybeSendDigest(force = false): Promise<boolean> {
  const now = new Date();
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Beirut", weekday: "short", hour: "2-digit", hour12: false })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const due = parts.weekday === "Sun" && Number(parts.hour) >= 18;
  if (!due && !force) return false;
  const week = beirutDate(now);
  // Claim the week first: two knocks at once still send one summary.
  if (!force && !(await createJSON(`push/digest-${week}.json`, { at: now.toISOString() }))) return false;
  const s = await weeklySummary();
  await notify("digest", { ...s, tag: `digest-${week}` });
  return true;
}
