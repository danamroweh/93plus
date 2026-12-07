/**
 * 93+ · Where a visitor came from, and on what
 *
 * Shared by the tracking endpoint and the order action, so a visit and the
 * order it turns into carry the same source name.
 *
 * Source, best signal first:
 *   1. a tagged link — `?from=ig-story-dec7` (or utm_source / utm_campaign)
 *   2. the page that linked here (the browser's referrer)
 *   3. an in-app browser that names itself (Instagram, Facebook)
 *   4. nothing at all — typed in, a bookmark, or WhatsApp, which never says
 */

export type RawSource = { from?: string; ref?: string; utm?: string };

const clean = (s: string, max = 48) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max);

const HOSTS: [RegExp, string][] = [
  [/(^|\.)instagram\.com$/, "Instagram"],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me)$/, "Facebook"],
  [/(^|\.)(whatsapp\.com|wa\.me)$/, "WhatsApp"],
  [/(^|\.)tiktok\.com$/, "TikTok"],
  [/(^|\.)(t\.co|x\.com|twitter\.com)$/, "X"],
  [/(^|\.)google\.[a-z.]+$/, "Google"],
  [/(^|\.)bing\.com$/, "Bing"],
  [/(^|\.)(duckduckgo\.com|search\.yahoo\.com|yandex\.[a-z]+)$/, "Search"],
  [/(^|\.)snapchat\.com$/, "Snapchat"],
  [/(^|\.)(youtube\.com|youtu\.be)$/, "YouTube"],
  [/(^|\.)telegram\.(org|me)$|(^|\.)t\.me$/, "Telegram"],
];

export const DIRECT = "Direct or WhatsApp";

/** One name per source: "Link: ig-story-dec7", "Instagram", "Direct or WhatsApp". */
export function sourceLabel(raw: RawSource | undefined, ua = "", ownHost = ""): string {
  const from = clean(String(raw?.from ?? ""));
  if (from) return `Link: ${from}`;
  const utm = clean(String(raw?.utm ?? ""));
  if (utm) return `Link: ${utm}`;
  const ref = String(raw?.ref ?? "");
  if (ref) {
    try {
      const host = new URL(ref).hostname.replace(/^www\./, "").toLowerCase();
      if (host && host !== ownHost.replace(/^www\./, "")) {
        for (const [re, name] of HOSTS) if (re.test(host)) return name;
        return `Site: ${host.slice(0, 40)}`;
      }
    } catch {
      /* not a URL */
    }
  }
  if (/Instagram/i.test(ua)) return "Instagram";
  if (/FBAN|FBAV|FB_IAB/i.test(ua)) return "Facebook";
  if (/TikTok|musical_ly|BytedanceWebview/i.test(ua)) return "TikTok";
  if (/Snapchat/i.test(ua)) return "Snapchat";
  return DIRECT;
}

/** "iPhone · Instagram app", "Android · Chrome", "Mac · Safari". */
export function deviceLabel(ua: string): string {
  const os = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Macintosh|Mac OS X/.test(ua)
          ? "Mac"
          : /Windows/.test(ua)
            ? "Windows"
            : /Linux/.test(ua)
              ? "Linux"
              : "Other";
  const app = /Instagram/i.test(ua)
    ? "Instagram app"
    : /FBAN|FBAV|FB_IAB/i.test(ua)
      ? "Facebook app"
      : /TikTok|musical_ly/i.test(ua)
        ? "TikTok app"
        : /Snapchat/i.test(ua)
          ? "Snapchat app"
          : /EdgA?\//.test(ua)
            ? "Edge"
            : /SamsungBrowser/.test(ua)
              ? "Samsung"
              : /CriOS|Chrome\//.test(ua)
                ? "Chrome"
                : /FxiOS|Firefox\//.test(ua)
                  ? "Firefox"
                  : /Safari\//.test(ua)
                    ? "Safari"
                    : "";
  return app ? `${os} · ${app}` : os;
}

/** Link previews, crawlers, monitors and headless test browsers. */
export const isBot = (ua: string) =>
  !ua ||
  /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp\/|telegram|discord|slack|curl|wget|python|node-fetch|axios|headless|lighthouse|pagespeed|monitor|uptime/i.test(
    ua,
  );
