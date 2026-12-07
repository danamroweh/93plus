/**
 * 93+ · Visit counting, browser side
 *
 * Anonymous: the browser keeps a random visitor id (localStorage) and a
 * visit id (sessionStorage, new after 30 minutes away). Events queue up and
 * go out in small batches to /api/t — on a timer, at once for a cart or an
 * order, and with sendBeacon as the page goes away.
 *
 * Off in the shop editor, and off for good on any browser the editor has
 * been opened in (Dana's and Hadi's own phones), so they never count
 * themselves.
 */

import type { RawSource } from "./source";

const VID = "93plus:vid";
const SID = "93plus:sid";
const SEEN = "93plus:seen";
const SRC = "93plus:src";
const FIRST = "93plus:first";
const PREV = "93plus:prev";
export const ME = "93plus:me";

const IDLE_MS = 30 * 60_000;
const WEEK_MS = 7 * 86_400_000;
const TAG_PARAMS = ["from", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "fbclid", "igshid"];

type Event = Record<string, unknown> & { type: string };

let queue: Event[] = [];
let timer: number | null = null;

const rid = () => {
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 20);
};

function store(kind: "local" | "session") {
  try {
    return kind === "local" ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

function off() {
  if (typeof window === "undefined") return true;
  if (window.location.pathname.startsWith("/admin")) return true;
  return store("local")?.getItem(ME) === "1";
}

/** Visitor and visit ids; a new visit records where it came from. */
function ids() {
  const local = store("local");
  const session = store("session");
  let vid = local?.getItem(VID) ?? "";
  if (!vid) {
    vid = rid();
    local?.setItem(VID, vid);
    session?.setItem(FIRST, "1");
  }
  const now = Date.now();
  let sid = session?.getItem(SID) ?? "";
  const seen = Number(session?.getItem(SEEN) ?? 0);
  if (!sid || now - seen > IDLE_MS) {
    sid = rid();
    session?.setItem(SID, sid);
    session?.setItem(SRC, JSON.stringify(captureSource()));
  }
  session?.setItem(SEEN, String(now));
  return { vid, sid, first: session?.getItem(FIRST) === "1" };
}

/** The tag on the link they came in by, or the page that sent them. */
function captureSource(): RawSource {
  const url = new URL(window.location.href);
  const from = url.searchParams.get("from") ?? "";
  const utm = [url.searchParams.get("utm_source"), url.searchParams.get("utm_campaign")].filter(Boolean).join("-");
  const ref = document.referrer && !document.referrer.startsWith(window.location.origin) ? document.referrer : "";
  const src: RawSource = { from, ref, utm };
  if (from || utm || ref) {
    try {
      store("local")?.setItem(PREV, JSON.stringify({ ...src, at: Date.now() }));
    } catch {
      /* full or blocked */
    }
  }
  // Take the tag off the address, so a visitor who shares the page doesn't
  // pass the same tag on and blur where people really came from.
  if (TAG_PARAMS.some((p) => url.searchParams.has(p))) {
    for (const p of TAG_PARAMS) url.searchParams.delete(p);
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }
  return src;
}

/** Where this visit came from, as the order action wants it. */
export function visitSource(): { src?: RawSource; prev?: RawSource } {
  try {
    const src = JSON.parse(store("session")?.getItem(SRC) ?? "null") ?? undefined;
    const prev = JSON.parse(store("local")?.getItem(PREV) ?? "null");
    return { src, prev: prev && Date.now() - Number(prev.at) < WEEK_MS ? prev : undefined };
  } catch {
    return {};
  }
}

function flush(useBeacon = false) {
  if (timer) {
    window.clearTimeout(timer);
    timer = null;
  }
  if (!queue.length || off()) {
    queue = [];
    return;
  }
  const { vid, sid, first } = ids();
  const body = JSON.stringify({ vid, sid, first, ...visitSource(), events: queue.splice(0, 40) });
  if (useBeacon && navigator.sendBeacon?.("/api/t", new Blob([body], { type: "text/plain" }))) return;
  void fetch("/api/t", { method: "POST", body, keepalive: true, headers: { "content-type": "text/plain" } }).catch(() => {});
}

/** Queue one event. Carts, checkouts and orders go out at once. */
export function track(type: string, data: Record<string, unknown> = {}) {
  if (off()) return;
  ids();
  queue.push({ type, ...data });
  if (type === "cart" || type === "order" || type === "checkout" || queue.length >= 20) flush();
  else if (!timer) timer = window.setTimeout(() => flush(), 2_000);
}

/** Send whatever is queued as the page goes to the background or away. */
export function flushOnHide() {
  const onHide = () => document.visibilityState === "hidden" && flush(true);
  document.addEventListener("visibilitychange", onHide);
  window.addEventListener("pagehide", () => flush(true));
  return () => document.removeEventListener("visibilitychange", onHide);
}

/**
 * "real-madrid-home-26-27--fan--m--blank" → handle + stock slot "Fan/M".
 * Variant ids are built in commerce/mock.ts.
 */
export function variantParts(variantId: string) {
  const parts = variantId.split("--");
  const handle = parts[0];
  const up = (s: string) => s.toUpperCase();
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  if (parts.length >= 4) return { handle, key: `${cap(parts[1])}/${up(parts[2])}` };
  if (parts.length === 3) return { handle, key: up(parts[1]) };
  return { handle, key: "" };
}
