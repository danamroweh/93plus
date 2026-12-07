"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { flushOnHide, track } from "@/lib/analytics/client";

/**
 * Counts page views, taps on WhatsApp links, and how long the first page
 * took to show its main picture (largest contentful paint). Draws nothing.
 * See analytics/client.ts for what is kept and what isn't.
 */
export function Tracker() {
  const pathname = usePathname();

  useEffect(() => {
    const stop = flushOnHide();

    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (a && /wa\.me|whatsapp\.com/.test(a.href)) track("whatsapp", { path: window.location.pathname });
    };
    document.addEventListener("click", onClick, { capture: true });

    // The first page's load time, as Chrome and Android report it (Safari doesn't).
    let lcp = 0;
    let sent = false;
    let observer: PerformanceObserver | null = null;
    try {
      observer = new PerformanceObserver((list) => {
        const last = list.getEntries().at(-1);
        if (last) lcp = last.startTime;
      });
      observer.observe({ type: "largest-contentful-paint", buffered: true });
    } catch {
      /* not supported */
    }
    const path = window.location.pathname;
    const report = () => {
      if (sent || !lcp) return;
      sent = true;
      observer?.disconnect();
      track("vitals", { path, lcp: Math.round(lcp) });
    };
    const t = window.setTimeout(report, 8_000);
    const onHide = () => document.visibilityState === "hidden" && report();
    document.addEventListener("visibilitychange", onHide);

    return () => {
      stop();
      document.removeEventListener("click", onClick, { capture: true });
      document.removeEventListener("visibilitychange", onHide);
      window.clearTimeout(t);
      observer?.disconnect();
    };
  }, []);

  useEffect(() => {
    // A moment for the new page's title to land.
    const t = window.setTimeout(() => track("view", { path: pathname, title: document.title }), 400);
    return () => window.clearTimeout(t);
  }, [pathname]);

  return null;
}

/** On the 404 page: someone followed a broken link. */
export function TrackNotFound() {
  useEffect(() => {
    track("notfound", { path: window.location.pathname });
  }, []);
  return null;
}
