/**
 * Netlify scheduled function: every hour on Sundays (UTC), ask the shop to
 * send the weekly summary. The shop decides whether it's time (Sunday from
 * 18:00 Beirut) and sends it once. See src/app/api/digest/route.ts.
 */
export default async () => {
  const base = process.env.URL || "https://93plus.net";
  const res = await fetch(`${base}/api/digest`, { headers: { "user-agent": "93plus-weekly-digest" } });
  return new Response(await res.text(), { status: res.status });
};

export const config = { schedule: "0 * * * 0" };
