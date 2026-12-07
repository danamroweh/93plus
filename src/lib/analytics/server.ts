import { readJSON, update } from "@/lib/store";
import { entriesOf, loadDoc } from "@/lib/commerce/inventory";
import { listOrders, type Order } from "@/lib/commerce/orders";
import { DIRECT, deviceLabel, sourceLabel, type RawSource } from "./source";

/**
 * 93+ · Visitors and insights
 *
 * The shop's own, anonymous visit counting. A visitor is a random id their
 * browser keeps; no IP address or anything personal is stored. Every page
 * sends small batches of events (analytics/client.ts) to /api/t, which lands
 * here and updates two things in the store:
 *
 *   track/live.json        the last 300 visits, step by step — the editor's
 *                          Visitors list
 *   track/day/<date>.json  that day's counts — the editor's Insights
 *
 * Orders aren't counted here: the order book (orders.ts) is the truth for
 * sales, and each order carries the source its visit came from.
 */

const TZ = "Asia/Beirut";
const LIVE = "track/live.json";
const LIVE_MAX = 300;
const PATH_MAX = 40;
const dayKey = (date: string) => `track/day/${date}.json`;

export const beirutDate = (d = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const beirutHour = (d = new Date()) =>
  Number(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hour12: false }).format(d)) % 24;

// ── what the browser sends ────────────────────────────────────────────

export type TrackEvent =
  | { type: "view"; path: string; title?: string }
  | { type: "size" | "soldout"; handle: string; key: string }
  | { type: "cart"; handle: string; key?: string; qty?: number }
  | { type: "checkout" }
  | { type: "order"; number: string }
  | { type: "search"; q: string; results: number }
  | { type: "whatsapp"; path: string }
  | { type: "notfound"; path: string }
  | { type: "error"; message: string }
  | { type: "vitals"; path: string; lcp: number };

export type Batch = {
  vid: string;
  sid: string;
  /** This browser has never been here before. */
  first: boolean;
  src?: RawSource;
  /** The last non-direct source within a week, for a visit that came back direct. */
  prev?: RawSource;
  events: TrackEvent[];
};

const ID = /^[A-Za-z0-9_-]{8,40}$/;
const str = (v: unknown, max: number) => String(v ?? "").slice(0, max);
const pathOf = (v: unknown) => {
  const p = str(v, 200).split(/[?#]/)[0];
  return p.startsWith("/") ? p : "/";
};
const handleOf = (v: unknown) => str(v, 80).toLowerCase().replace(/[^a-z0-9-]/g, "");
const keyOf = (v: unknown) => str(v, 30).replace(/[^A-Za-z0-9/+ -]/g, "");

/** Nothing the page sends is trusted: types, lengths and counts are checked here. */
export function cleanBatch(raw: unknown): Batch | null {
  const b = raw as Partial<Batch> | null;
  if (!b || !ID.test(String(b.vid)) || !ID.test(String(b.sid)) || !Array.isArray(b.events)) return null;
  const src = (r: unknown): RawSource | undefined => {
    const s = r as RawSource | undefined;
    if (!s || typeof s !== "object") return undefined;
    return { from: str(s.from, 60), ref: str(s.ref, 300), utm: str(s.utm, 60) };
  };
  const events: TrackEvent[] = [];
  for (const e of b.events.slice(0, 40) as Record<string, unknown>[]) {
    switch (e?.type) {
      case "view":
        events.push({ type: "view", path: pathOf(e.path), title: str(e.title, 90) });
        break;
      case "size":
      case "soldout":
        events.push({ type: e.type, handle: handleOf(e.handle), key: keyOf(e.key) });
        break;
      case "cart":
        events.push({
          type: "cart",
          handle: handleOf(e.handle),
          key: keyOf(e.key),
          qty: Math.max(1, Math.min(20, Math.floor(Number(e.qty) || 1))),
        });
        break;
      case "checkout":
        events.push({ type: "checkout" });
        break;
      case "order":
        events.push({ type: "order", number: str(e.number, 20) });
        break;
      case "search": {
        const q = str(e.q, 40).trim().toLowerCase().replace(/\s+/g, " ");
        if (q.length >= 2) events.push({ type: "search", q, results: Math.max(0, Math.floor(Number(e.results) || 0)) });
        break;
      }
      case "whatsapp":
      case "notfound":
        events.push({ type: e.type, path: pathOf(e.path) });
        break;
      case "error":
        events.push({ type: "error", message: str(e.message, 120) });
        break;
      case "vitals": {
        const lcp = Math.round(Number(e.lcp));
        if (lcp > 0 && lcp < 120_000) events.push({ type: "vitals", path: pathOf(e.path), lcp });
        break;
      }
    }
  }
  if (!events.length) return null;
  return { vid: String(b.vid), sid: String(b.sid), first: Boolean(b.first), src: src(b.src), prev: src(b.prev), events };
}

// ── what the store keeps ──────────────────────────────────────────────

export type Step = { at: string; kind: string; label: string };

export type LiveSession = {
  sid: string;
  vid: string;
  start: string;
  last: string;
  source: string;
  place: string;
  device: string;
  /** First time this browser was ever here. */
  isNew: boolean;
  carted: boolean;
  ordered: boolean;
  path: Step[];
};

type Count = Record<string, number>;

export type Day = {
  date: string;
  /** Visitor ids seen this day — for unique visitors and one alert per visitor. */
  vids: string[];
  newVisitors: number;
  /** Steps reached per visit, as bits — so the funnel counts visits, not clicks. */
  ss: Record<string, number>;
  funnel: { visit: number; product: number; size: number; cart: number; checkout: number; order: number };
  sources: Record<string, { visits: number; carts: number }>;
  hours: number[];
  views: Count;
  carts: Count;
  searches: Record<string, { n: number; zero: number }>;
  soldout: Count;
  whatsapp: number;
  sizeGuide: number;
  notFound: Count;
  errors: Count;
  slow: Record<string, { n: number; total: number; slow: number }>;
  places: Count;
  devices: Count;
};

const emptyDay = (date: string): Day => ({
  date,
  vids: [],
  newVisitors: 0,
  ss: {},
  funnel: { visit: 0, product: 0, size: 0, cart: 0, checkout: 0, order: 0 },
  sources: {},
  hours: Array(24).fill(0),
  views: {},
  carts: {},
  searches: {},
  soldout: {},
  whatsapp: 0,
  sizeGuide: 0,
  notFound: {},
  errors: {},
  slow: {},
  places: {},
  devices: {},
});

const STEP = { product: 1, size: 2, cart: 4, checkout: 8, order: 16 } as const;
const bump = (o: Count, k: string, by = 1) => {
  o[k] = (o[k] ?? 0) + by;
};

// ── page names ────────────────────────────────────────────────────────

async function productTitles() {
  const doc = await loadDoc();
  return new Map(entriesOf(doc).map((e) => [e.handle, e.title]));
}

function pageLabel(path: string, title: string | undefined, titles: Map<string, string>) {
  const product = path.match(/^\/product\/([a-z0-9-]+)/);
  if (product) return titles.get(product[1]) ?? product[1];
  if (path === "/") return "Home";
  if (path === "/order") return "Order tracking";
  if (path === "/size-guide") return "Size guide";
  const t = (title ?? "").replace(/\s*\|\s*93\+$/, "").trim();
  if (t && !t.startsWith("93+ —")) return t;
  return path;
}

/** Where a request comes from, by Netlify's own geolocation. No IP is kept. */
export function placeOf(headers: Headers) {
  const raw = headers.get("x-nf-geo");
  if (raw) {
    try {
      const g = JSON.parse(Buffer.from(raw, "base64").toString("utf8")) as {
        city?: string;
        country?: { code?: string; name?: string };
      };
      const country = g.country?.name ?? g.country?.code ?? "";
      return [g.city, country].filter(Boolean).join(", ").slice(0, 60) || "Unknown";
    } catch {
      /* fall through */
    }
  }
  return headers.get("x-country") ?? "Local";
}

// ── one batch ─────────────────────────────────────────────────────────

export type Alert = { kind: "visitor" | "cart"; title: string; body: string; url: string; tag?: string };

/**
 * Applies one batch to today's counts and the live list. Returns the alerts
 * it should raise: a visitor's first visit of the day, and every add to cart.
 */
export async function recordBatch(b: Batch, ctx: { ua: string; place: string; host: string }): Promise<Alert[]> {
  const now = new Date();
  const date = beirutDate(now);
  const titles = await productTitles();
  let source = sourceLabel(b.src, ctx.ua, ctx.host);
  if (source === DIRECT && b.prev) {
    const back = sourceLabel(b.prev, "", ctx.host);
    if (back !== DIRECT) source = `${back} (came back)`;
  }
  const device = deviceLabel(ctx.ua);
  const firstView = b.events.find((e) => e.type === "view") as { path: string; title?: string } | undefined;

  let alerts: Alert[] = [];
  await update<Day>(dayKey(date), (current) => {
    const d = current ?? emptyDay(date);
    alerts = [];
    const freshVisit = !(b.sid in d.ss);
    if (freshVisit) {
      d.ss[b.sid] = 0;
      d.funnel.visit += 1;
      d.sources[source] ??= { visits: 0, carts: 0 };
      d.sources[source].visits += 1;
      d.hours[beirutHour(now)] += 1;
      bump(d.places, ctx.place);
      bump(d.devices, device.split(" · ")[0]);
    }
    if (!d.vids.includes(b.vid)) {
      if (d.vids.length < 20_000) d.vids.push(b.vid);
      if (b.first) d.newVisitors += 1;
      const where = firstView ? pageLabel(firstView.path, firstView.title, titles) : "the shop";
      alerts.push({
        kind: "visitor",
        title: b.first ? "👀 Someone new on 93+" : "👀 Someone's back on 93+",
        body: `${ctx.place} · ${device.split(" · ")[0]} · from ${source} — looking at ${where}`,
        url: "/admin#visitors",
        tag: `visitor-${b.vid}`,
      });
    }
    const reach = (bit: number, name: keyof Day["funnel"]) => {
      if (!(d.ss[b.sid] & bit)) {
        d.ss[b.sid] |= bit;
        d.funnel[name] += 1;
        return true;
      }
      return false;
    };
    for (const e of b.events) {
      switch (e.type) {
        case "view": {
          const product = e.path.match(/^\/product\/([a-z0-9-]+)/);
          if (product && titles.has(product[1])) {
            bump(d.views, product[1]);
            reach(STEP.product, "product");
          }
          if (e.path === "/size-guide") d.sizeGuide += 1;
          break;
        }
        case "size":
          reach(STEP.size, "size");
          break;
        case "soldout":
          bump(d.soldout, `${e.handle}|${e.key}`);
          break;
        case "cart": {
          bump(d.carts, e.handle, e.qty ?? 1);
          reach(STEP.size, "size");
          if (reach(STEP.cart, "cart")) {
            d.sources[source] ??= { visits: 0, carts: 0 };
            d.sources[source].carts += 1;
          }
          const title = titles.get(e.handle) ?? e.handle;
          alerts.push({
            kind: "cart",
            title: `🛒 ${title}`,
            body: `Added to cart${e.key ? ` (${e.key.replace("/", " · ")})` : ""} — ${ctx.place} · from ${source}`,
            url: "/admin#visitors",
          });
          break;
        }
        case "checkout":
          reach(STEP.checkout, "checkout");
          break;
        case "order":
          reach(STEP.order, "order");
          break;
        case "search": {
          d.searches[e.q] ??= { n: 0, zero: 0 };
          d.searches[e.q].n += 1;
          if (e.results === 0) d.searches[e.q].zero += 1;
          break;
        }
        case "whatsapp":
          d.whatsapp += 1;
          break;
        case "notfound":
          bump(d.notFound, e.path);
          break;
        case "error":
          bump(d.errors, e.message);
          break;
        case "vitals": {
          const p = e.path.replace(/^\/(product|collection|league)\/.+/, "/$1/…");
          d.slow[p] ??= { n: 0, total: 0, slow: 0 };
          d.slow[p].n += 1;
          d.slow[p].total += e.lcp;
          if (e.lcp > 4000) d.slow[p].slow += 1;
          break;
        }
      }
    }
    return d;
  });

  await update<{ sessions: LiveSession[] }>(LIVE, (current) => {
    const sessions = current?.sessions ?? [];
    const at = sessions.findIndex((s) => s.sid === b.sid);
    const s: LiveSession =
      at === -1
        ? {
            sid: b.sid,
            vid: b.vid,
            start: now.toISOString(),
            last: now.toISOString(),
            source,
            place: ctx.place,
            device,
            isNew: b.first,
            carted: false,
            ordered: false,
            path: [],
          }
        : { ...sessions[at], path: [...sessions[at].path] };
    s.last = now.toISOString();
    const add = (kind: string, label: string) => {
      const prev = s.path[s.path.length - 1];
      if (prev && prev.kind === kind && prev.label === label) return;
      s.path.push({ at: now.toISOString(), kind, label });
    };
    const broken = new Set(b.events.flatMap((e) => (e.type === "notfound" ? [e.path] : [])));
    for (const e of b.events) {
      if (e.type === "view") {
        if (!broken.has(e.path)) add("page", pageLabel(e.path, e.title, titles));
      }
      else if (e.type === "cart") {
        s.carted = true;
        add("cart", `${titles.get(e.handle) ?? e.handle}${e.key ? ` (${e.key.replace("/", " · ")})` : ""}`);
      } else if (e.type === "checkout") add("checkout", "Checkout");
      else if (e.type === "order") {
        s.ordered = true;
        add("order", `Order ${e.number}`);
      } else if (e.type === "search") add("search", `“${e.q}”${e.results ? "" : " — nothing found"}`);
      else if (e.type === "soldout") add("soldout", `${titles.get(e.handle) ?? e.handle} ${e.key.replace("/", " · ")} sold out`);
      else if (e.type === "whatsapp") add("whatsapp", "Tapped WhatsApp");
      else if (e.type === "notfound") add("notfound", `Broken link ${e.path}`);
    }
    if (s.path.length > PATH_MAX) s.path = s.path.slice(-PATH_MAX);
    const rest = at === -1 ? sessions : sessions.filter((_, i) => i !== at);
    return { sessions: [s, ...rest].slice(0, LIVE_MAX) };
  });

  return alerts;
}

// ── reading ───────────────────────────────────────────────────────────

export async function liveSessions(): Promise<LiveSession[]> {
  return (await readJSON<{ sessions: LiveSession[] }>(LIVE))?.sessions ?? [];
}

function lastDates(n: number) {
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(beirutDate(new Date(Date.now() - i * 86_400_000)));
  return [...new Set(out)];
}

const top = <T,>(entries: [string, T][], score: (v: T) => number, n = 8) =>
  entries.filter(([, v]) => score(v) > 0).sort((a, b) => score(b[1]) - score(a[1])).slice(0, n);

export type Insights = Awaited<ReturnType<typeof insights>>;

/** Everything the Insights room shows, for the last `days` days. */
export async function insights(days: number) {
  const dates = lastDates(days);
  const [docs, allOrders, titles] = await Promise.all([
    Promise.all(dates.map((d) => readJSON<Day>(dayKey(d)).catch(() => null))),
    listOrders().catch(() => [] as Order[]),
    productTitles(),
  ]);
  const ds = docs.filter((d): d is Day => Boolean(d));
  const since = dates[dates.length - 1];
  const inRange = (o: Order) => beirutDate(new Date(o.placedAt)) >= since;
  const orders = allOrders.filter((o) => inRange(o) && o.status !== "Cancelled");

  const sum = (f: (d: Day) => number) => ds.reduce((n, d) => n + f(d), 0);
  const merge = (f: (d: Day) => Count) => {
    const out: Count = {};
    for (const d of ds) for (const [k, v] of Object.entries(f(d))) bump(out, k, v);
    return out;
  };

  const funnel = {
    visit: sum((d) => d.funnel.visit),
    product: sum((d) => d.funnel.product),
    size: sum((d) => d.funnel.size),
    cart: sum((d) => d.funnel.cart),
    checkout: sum((d) => d.funnel.checkout),
    order: orders.length,
  };

  // What people want
  const searches: Record<string, { n: number; zero: number }> = {};
  for (const d of ds)
    for (const [q, v] of Object.entries(d.searches)) {
      searches[q] ??= { n: 0, zero: 0 };
      searches[q].n += v.n;
      searches[q].zero += v.zero;
    }
  const views = merge((d) => d.views);
  const sold: Count = {};
  for (const o of orders) for (const l of o.lines ?? []) bump(sold, l.handle, l.quantity);
  const soldout = merge((d) => d.soldout);

  // Which posts sell
  const sources: Record<string, { visits: number; carts: number; orders: number; cents: number }> = {};
  for (const d of ds)
    for (const [k, v] of Object.entries(d.sources)) {
      sources[k] ??= { visits: 0, carts: 0, orders: 0, cents: 0 };
      sources[k].visits += v.visits;
      sources[k].carts += v.carts;
    }
  for (const o of orders) {
    const k = o.source ?? "Unknown";
    sources[k] ??= { visits: 0, carts: 0, orders: 0, cents: 0 };
    sources[k].orders += 1;
    sources[k].cents += o.totalCents;
  }

  // When people shop
  const hours = Array(24).fill(0) as number[];
  for (const d of ds) d.hours.forEach((n, h) => (hours[h] += n));
  const weekdays = Array(7).fill(0) as number[];
  for (const d of ds) weekdays[new Date(`${d.date}T12:00:00Z`).getUTCDay()] += d.funnel.visit;

  // Who buys
  const phoneKey = (p: string) => p.replace(/\D/g, "").slice(-8);
  const ordersPerPhone: Count = {};
  for (const o of allOrders) if (o.status !== "Cancelled") bump(ordersPerPhone, phoneKey(o.phone));
  const cents = orders.reduce((n, o) => n + o.totalCents, 0);
  const prints: Count = {};
  for (const o of orders) for (const l of o.lines ?? []) if (l.print) bump(prints, l.print, l.quantity);

  // Health
  const slow = Object.entries(
    ds.reduce<Record<string, { n: number; total: number; slow: number }>>((acc, d) => {
      for (const [k, v] of Object.entries(d.slow)) {
        acc[k] ??= { n: 0, total: 0, slow: 0 };
        acc[k].n += v.n;
        acc[k].total += v.total;
        acc[k].slow += v.slow;
      }
      return acc;
    }, {}),
  ).map(([path, v]) => ({ path, loads: v.n, avgMs: Math.round(v.total / v.n), slow: v.slow }));

  const title = (h: string) => titles.get(h) ?? h;
  return {
    days,
    since,
    visitors: ds.reduce((n, d) => n + d.vids.length, 0),
    newVisitors: sum((d) => d.newVisitors),
    visits: funnel.visit,
    funnel,
    wanted: {
      nothingFound: top(Object.entries(searches), (v) => v.zero).map(([q, v]) => ({ q, n: v.zero })),
      searches: top(Object.entries(searches), (v) => v.n).map(([q, v]) => ({ q, n: v.n, zero: v.zero })),
      soldOut: top(Object.entries(soldout), (n) => n).map(([k, n]) => {
        const [h, key] = k.split("|");
        return { product: title(h), size: key.replace("/", " · "), n };
      }),
      lookedNotBought: top(
        Object.entries(views).filter(([h, n]) => n >= 5 && !sold[h]),
        (n) => n,
      ).map(([h, n]) => ({ product: title(h), views: n })),
      mostViewed: top(Object.entries(views), (n) => n).map(([h, n]) => ({ product: title(h), views: n, sold: sold[h] ?? 0 })),
    },
    sources: Object.entries(sources)
      .map(([name, v]) => ({ name, ...v }))
      .sort((a, b) => b.cents - a.cents || b.orders - a.orders || b.visits - a.visits),
    when: { hours, weekdays },
    buyers: {
      orders: orders.length,
      cents,
      average: orders.length ? Math.round(cents / orders.length) : 0,
      repeat: orders.filter((o) => (ordersPerPhone[phoneKey(o.phone)] ?? 0) > 1).length,
      areas: top(Object.entries(orders.reduce<Count>((c, o) => (bump(c, o.area), c), {})), (n) => n),
      payments: top(Object.entries(orders.reduce<Count>((c, o) => (bump(c, o.payment), c), {})), (n) => n),
      prints: top(Object.entries(prints), (n) => n),
    },
    asks: { whatsapp: sum((d) => d.whatsapp), sizeGuide: sum((d) => d.sizeGuide) },
    health: {
      errors: top(Object.entries(merge((d) => d.errors)), (n) => n),
      notFound: top(Object.entries(merge((d) => d.notFound)), (n) => n),
      slow: slow.sort((a, b) => b.avgMs - a.avgMs).slice(0, 6),
    },
    places: top(Object.entries(merge((d) => d.places)), (n) => n, 6),
    devices: top(Object.entries(merge((d) => d.devices)), (n) => n, 6),
  };
}
