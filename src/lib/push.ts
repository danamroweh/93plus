import webpush from "web-push";
import { createJSON, readJSON, update } from "@/lib/store";

/**
 * 93+ · Editor alerts (web push)
 *
 * The shop editor installs as an app on Dana's and Hadi's phones (Add to
 * Home Screen) and asks to send notifications. Each phone that says yes is
 * a subscription here, with the alerts it wants. Sending goes through the
 * phone's own push service (Apple, Google, Mozilla) — free, no accounts.
 *
 * The signing keys (VAPID) are made on first use and kept in the store, so
 * nobody has to create or paste one.
 */

export type AlertKind = "visitor" | "cart" | "order" | "digest";
export const ALERT_KINDS: AlertKind[] = ["visitor", "cart", "order", "digest"];

export type Subscription = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  /** "iPhone · Safari" — so the list says which phone is which. */
  label: string;
  kinds: AlertKind[];
  createdAt: string;
};

type Keys = { publicKey: string; privateKey: string };
const KEYS = "push/vapid.json";
const SUBS = "push/subs.json";

async function vapid(): Promise<Keys> {
  const have = await readJSON<Keys>(KEYS);
  if (have) return have;
  // Two first-ever requests at once: only one set of keys survives.
  await createJSON(KEYS, webpush.generateVAPIDKeys());
  return (await readJSON<Keys>(KEYS))!;
}

export async function publicKey() {
  return (await vapid()).publicKey;
}

/** Only the browsers' own push services — never a URL someone made up. */
const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;

export function validSubscription(raw: unknown): Pick<Subscription, "endpoint" | "keys"> | null {
  const s = raw as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  try {
    const url = new URL(String(s?.endpoint ?? ""));
    if (url.protocol !== "https:" || !PUSH_HOSTS.test(url.hostname)) return null;
    const p256dh = String(s?.keys?.p256dh ?? "");
    const auth = String(s?.keys?.auth ?? "");
    if (!/^[A-Za-z0-9_-]{40,200}$/.test(p256dh) || !/^[A-Za-z0-9_-]{8,60}$/.test(auth)) return null;
    return { endpoint: url.toString(), keys: { p256dh, auth } };
  } catch {
    return null;
  }
}

export async function subscriptions(): Promise<Subscription[]> {
  return (await readJSON<{ subs: Subscription[] }>(SUBS))?.subs ?? [];
}

export async function saveSubscription(sub: Subscription) {
  await update<{ subs: Subscription[] }>(SUBS, (cur) => ({
    subs: [sub, ...(cur?.subs ?? []).filter((s) => s.endpoint !== sub.endpoint)].slice(0, 20),
  }));
}

export async function removeSubscription(endpoint: string) {
  await update<{ subs: Subscription[] }>(SUBS, (cur) => ({
    subs: (cur?.subs ?? []).filter((s) => s.endpoint !== endpoint),
  }));
}

export type Payload = { title: string; body: string; url: string; tag?: string };

/**
 * Sends one alert to every phone that wants this kind (or to one phone).
 * Phones that uninstalled the app answer 404/410 and are forgotten.
 * Never throws: an alert that can't go out must not break the shop.
 */
export async function notify(kind: AlertKind, payload: Payload, only?: string): Promise<number> {
  try {
    const subs = (await subscriptions()).filter((s) => (only ? s.endpoint === only : s.kinds.includes(kind)));
    if (!subs.length) return 0;
    const k = await vapid();
    const subject = process.env.SITE_URL || process.env.URL || "https://93plus.net";
    const body = JSON.stringify({ ...payload, kind });
    const results = await Promise.allSettled(
      subs.map((s) =>
        webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, body, {
          vapidDetails: { subject, publicKey: k.publicKey, privateKey: k.privateKey },
          TTL: kind === "digest" ? 86_400 : 3_600,
          urgency: kind === "order" ? "high" : "normal",
          timeout: 5_000,
        }),
      ),
    );
    const gone = results.flatMap((r, i) => {
      const code = r.status === "rejected" ? (r.reason as { statusCode?: number })?.statusCode : 0;
      return code === 404 || code === 410 ? [subs[i].endpoint] : [];
    });
    for (const g of gone) await removeSubscription(g);
    for (const r of results)
      if (r.status === "rejected" && !gone.length) console.error("[push]", String((r.reason as Error)?.message ?? r.reason).slice(0, 200));
    return results.filter((r) => r.status === "fulfilled").length;
  } catch (err) {
    console.error("[push] not sent", err);
    return 0;
  }
}
