"use client";

import { useEffect, useState } from "react";
import { insightsAction, visitorsAction } from "@/app/admin/actions";
import type { Insights, LiveSession } from "@/lib/analytics/server";
import { autoCategories, type AdminSnapshot } from "@/lib/admin/types";
import { cn, formatPrice } from "@/lib/utils";
import { Button, IconButton, IconClose, Label, Segmented, Sheet, Spinner, inputClass, type ToastState } from "./parts";

/**
 * Who's on the shop, and what the visits add up to. "Right now" is the live
 * list of visits; "Insights" is the counts — where people drop off, what
 * they want, which posts sell, when they shop, who buys, shop health.
 */

const ago = (iso: string) => {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
};

const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : "—");
const sourceName = (s: string) => s.replace(/^Link: /, "🔗 ");

export function VisitorsRoom({
  data,
  view,
  onView,
  onToast,
}: {
  data: AdminSnapshot;
  view: "live" | "insights";
  onView: (v: "live" | "insights") => void;
  onToast: (t: ToastState) => void;
}) {
  const [sessions, setSessions] = useState<LiveSession[] | null>(null);
  const [days, setDays] = useState<1 | 7 | 30>(7);
  const [ins, setIns] = useState<{ days: number; data: Insights | null } | null>(null);
  const [linking, setLinking] = useState(false);
  // "Now" for the live dots, refreshed with the list rather than each render.
  const [now, setNow] = useState(0);

  useEffect(() => {
    if (view !== "live") return;
    let stopped = false;
    const load = () =>
      visitorsAction()
        .then((next) => {
          if (!stopped && next) {
            setSessions(next);
            setNow(Date.now());
          }
        })
        .catch(() => {});
    load();
    const tick = () => document.visibilityState === "visible" && load();
    const t = window.setInterval(tick, 15_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      stopped = true;
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [view]);

  useEffect(() => {
    if (view !== "insights") return;
    let stopped = false;
    insightsAction(days)
      .catch(() => null)
      .then((data) => !stopped && setIns({ days, data }));
    return () => {
      stopped = true;
    };
  }, [view, days]);

  const active = (sessions ?? []).filter((s) => now - new Date(s.last).getTime() < 3 * 60_000).length;
  const today = (sessions ?? []).filter((s) => new Date(s.start).toDateString() === new Date(now || 0).toDateString()).length;

  return (
    <main className="mx-auto max-w-[1100px] px-4 pt-8 lg:px-8 lg:pt-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="t-display text-[clamp(2.75rem,8vw,5rem)] text-ink">Visitors</h1>
          <p className="mt-3 text-[16px] text-ink-dim">
            {sessions ? `${active} on the shop now · ${today} ${today === 1 ? "visit" : "visits"} today` : "Loading…"}
          </p>
        </div>
        <Button onClick={() => setLinking(true)}>Make a link</Button>
      </div>

      <div className="mt-8 max-w-[420px]">
        <Segmented
          label="Visitors view"
          value={view}
          onChange={onView}
          options={[
            { value: "live", label: "Right now" },
            { value: "insights", label: "Insights" },
          ]}
        />
      </div>

      {view === "live" ? (
        <Live sessions={sessions} now={now} />
      ) : (
        <>
          <div className="mt-6 flex gap-2">
            {([1, 7, 30] as const).map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={days === d}
                onClick={() => setDays(d)}
                className={cn(
                  "h-11 border px-4 text-[15px] font-medium transition-colors",
                  days === d ? "border-ink bg-ink text-ground" : "border-ink/25 text-ink hover:border-ink",
                )}
              >
                {d === 1 ? "Today" : d === 7 ? "7 days" : "30 days"}
              </button>
            ))}
          </div>
          {ins?.days === days && ins.data ? (
            <InsightsView i={ins.data} />
          ) : ins?.days === days ? (
            <p className="mt-10 text-[16px] text-ink-dim">Couldn&apos;t load the numbers. Reload the page.</p>
          ) : (
            <p className="mt-10 flex items-center gap-2 text-[16px] text-ink-dim">
              <Spinner /> Adding it up…
            </p>
          )}
        </>
      )}

      {linking && <LinkMaker data={data} onClose={() => setLinking(false)} onToast={onToast} />}
    </main>
  );
}

// ── right now ─────────────────────────────────────────────────────────

const STEP_TONE: Record<string, string> = {
  page: "text-ink",
  cart: "bg-ink px-1.5 text-ground",
  checkout: "bg-[#f3d9a4] px-1.5 text-[#6b4300]",
  order: "bg-[#d3ecd9] px-1.5 text-[#1f6234]",
  search: "border border-ink/25 px-1.5 text-ink",
  soldout: "text-ink-dim line-through",
  whatsapp: "border border-[#1f7a3f]/40 px-1.5 text-[#1f6234]",
  notfound: "text-ink-dim",
};

function Live({ sessions, now }: { sessions: LiveSession[] | null; now: number }) {
  if (!sessions) return <p className="mt-10 flex items-center gap-2 text-[16px] text-ink-dim"><Spinner /> Loading visits…</p>;
  if (!sessions.length)
    return (
      <div className="mt-16 text-center">
        <p className="text-[20px] font-medium text-ink">No visits yet.</p>
        <p className="mt-2 text-[16px] text-ink-dim">They show up here within seconds. Your own visits are never counted.</p>
      </div>
    );
  return (
    <ul className="mt-6 space-y-3 pb-10">
      {sessions.map((s) => {
        const live = now - new Date(s.last).getTime() < 3 * 60_000;
        return (
          <li key={s.sid} className="border border-ink/15 bg-surface p-4 sm:p-5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span
                aria-label={live ? "On the shop now" : "Left"}
                className={cn("h-2.5 w-2.5 shrink-0 rounded-full", live ? "bg-[#1f9d4f]" : "bg-ink/20")}
              />
              <span className="text-[17px] font-medium text-ink">{s.place}</span>
              <span className="text-[15px] text-ink-dim">{s.device}</span>
              <span className="ml-auto text-[14px] text-ink-dim">{live ? "Here now" : ago(s.last)}</span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px] font-medium uppercase tracking-[0.04em]">
              <span className="border border-ink/25 px-2 py-0.5 text-ink">From {sourceName(s.source)}</span>
              {s.isNew && <span className="bg-panel px-2 py-0.5 text-ink">First visit</span>}
              {s.ordered ? (
                <span className="bg-[#d3ecd9] px-2 py-0.5 text-[#1f6234]">Ordered</span>
              ) : s.carted ? (
                <span className="bg-ink px-2 py-0.5 text-ground">Added to cart</span>
              ) : null}
            </div>
            <p className="mt-3 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[15px] leading-snug">
              {s.path.map((step, i) => (
                <span key={i} className="inline-flex items-center gap-1.5">
                  {i > 0 && <span className="text-ink-dim">→</span>}
                  <span className={cn(STEP_TONE[step.kind] ?? "text-ink")}>{step.label}</span>
                </span>
              ))}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

// ── insights ──────────────────────────────────────────────────────────

function Card({ title, children, note }: { title: string; children: React.ReactNode; note?: React.ReactNode }) {
  return (
    <section className="border border-ink/15 bg-surface p-4 sm:p-6">
      <Label>{title}</Label>
      {children}
      {note && <p className="mt-4 text-[14px] text-ink-dim">{note}</p>}
    </section>
  );
}

function Rows({ rows, empty }: { rows: [string, React.ReactNode][]; empty: string }) {
  if (!rows.length) return <p className="text-[15px] text-ink-dim">{empty}</p>;
  return (
    <ul className="divide-y divide-ink/10">
      {rows.map(([a, b], i) => (
        <li key={i} className="flex items-baseline justify-between gap-4 py-2 text-[15px]">
          <span className="min-w-0 text-ink">{a}</span>
          <span className="shrink-0 text-ink-mid tabular-nums">{b}</span>
        </li>
      ))}
    </ul>
  );
}

function Bars({ values, labels, best }: { values: number[]; labels: string[]; best: string }) {
  const max = Math.max(1, ...values);
  return (
    <div>
      <div className="flex h-28 items-end gap-[3px]">
        {values.map((v, i) => (
          <div key={i} className="flex-1" title={`${labels[i]}: ${v}`}>
            <div
              className={cn("w-full", v === max && v > 0 ? "bg-ink" : "bg-ink/25")}
              style={{ height: `${Math.max(2, (v / max) * 100)}%` }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex gap-[3px] text-[11px] text-ink-dim">
        {labels.map((l, i) => (
          <span key={i} className="flex-1 text-center">
            {l}
          </span>
        ))}
      </div>
      <p className="mt-3 text-[15px] text-ink">{best}</p>
    </div>
  );
}

function InsightsView({ i }: { i: Insights }) {
  const steps: [string, number][] = [
    ["Visited", i.funnel.visit],
    ["Opened a shirt", i.funnel.product],
    ["Picked a size", i.funnel.size],
    ["Added to cart", i.funnel.cart],
    ["Opened checkout", i.funnel.checkout],
    ["Ordered", i.funnel.order],
  ];
  let worst: { from: string; to: string; lost: number; of: number } | null = null;
  for (let k = 1; k < steps.length; k++) {
    const [a, na] = steps[k - 1];
    const [b, nb] = steps[k];
    const lost = na - nb;
    if (na >= 3 && (!worst || lost / na > worst.lost / worst.of)) worst = { from: a, to: b, lost, of: na };
  }
  const hourLabels = Array.from({ length: 24 }, (_, h) => (h % 6 === 0 ? `${h}` : ""));
  const bestHour = i.when.hours.indexOf(Math.max(...i.when.hours));
  const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const bestDay = i.when.weekdays.indexOf(Math.max(...i.when.weekdays));
  const fmtHour = (h: number) => `${h % 12 || 12}${h < 12 ? " am" : " pm"}`;
  const conversion = pct(i.buyers.orders, i.visits);

  return (
    <div className="mt-6 space-y-4 pb-16">
      <div className="grid grid-cols-2 gap-px border border-ink/15 bg-ink/15 sm:grid-cols-5">
        {(
          [
            ["Visitors", String(i.visitors), `${i.newVisitors} new`],
            ["Visits", String(i.visits), ""],
            ["Orders", String(i.buyers.orders), `${conversion} of visits`],
            ["Sales", formatPrice(i.buyers.cents), ""],
            ["Average order", i.buyers.orders ? formatPrice(i.buyers.average) : "—", ""],
          ] as const
        ).map(([k, v, sub]) => (
          <div key={k} className="bg-surface p-4">
            <p className="text-[13px] font-medium uppercase tracking-[0.05em] text-ink-dim">{k}</p>
            <p className="mt-1 text-[26px] font-medium text-ink tabular-nums">{v}</p>
            {sub && <p className="text-[13px] text-ink-dim">{sub}</p>}
          </div>
        ))}
      </div>

      <Card
        title="Where people drop off"
        note={
          worst && worst.lost > 0
            ? `Biggest drop: ${worst.from.toLowerCase()} → ${worst.to.toLowerCase()} — ${worst.lost} of ${worst.of} stopped there.`
            : undefined
        }
      >
        <ul className="space-y-2.5">
          {steps.map(([name, n]) => (
            <li key={name}>
              <div className="flex justify-between text-[15px]">
                <span className="text-ink">{name}</span>
                <span className="text-ink-mid tabular-nums">
                  {n} <span className="text-ink-dim">· {pct(n, i.funnel.visit)}</span>
                </span>
              </div>
              <div className="mt-1 h-2.5 bg-ink/10">
                <div className="h-full bg-ink" style={{ width: `${i.funnel.visit ? Math.max(1, (n / i.funnel.visit) * 100) : 0}%` }} />
              </div>
            </li>
          ))}
        </ul>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Searched, found nothing" note="Things to stock, or names to add to search.">
          <Rows rows={i.wanted.nothingFound.map((s) => [`“${s.q}”`, `${s.n}×`])} empty="Every search found something." />
        </Card>
        <Card title="Tapped a sold-out size" note="Your restock list.">
          <Rows rows={i.wanted.soldOut.map((s) => [`${s.product} · ${s.size}`, `${s.n}×`])} empty="Nobody hit a sold-out size." />
        </Card>
        <Card title="Looked at a lot, never bought" note="Usually the photo or the price.">
          <Rows rows={i.wanted.lookedNotBought.map((p) => [p.product, `${p.views} views`])} empty="Nothing stands out yet." />
        </Card>
        <Card title="Most viewed">
          <Rows rows={i.wanted.mostViewed.map((p) => [p.product, `${p.views} views · ${p.sold} sold`])} empty="No shirt views yet." />
        </Card>
      </div>

      <Card title="Which posts sell" note="Make a tagged link for each post (Make a link, top right) to see it here by name.">
        {i.sources.length ? (
          <div className="-mx-1 overflow-x-auto">
            <table className="w-full min-w-[440px] text-left text-[15px]">
              <thead className="text-[12px] font-medium uppercase tracking-[0.05em] text-ink-dim">
                <tr>
                  <th className="px-1 py-1.5 font-medium">From</th>
                  <th className="px-1 py-1.5 text-right font-medium">Visits</th>
                  <th className="px-1 py-1.5 text-right font-medium">Carts</th>
                  <th className="px-1 py-1.5 text-right font-medium">Orders</th>
                  <th className="px-1 py-1.5 text-right font-medium">Sales</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink/10">
                {i.sources.map((s) => (
                  <tr key={s.name}>
                    <td className="px-1 py-2 text-ink">{sourceName(s.name)}</td>
                    <td className="px-1 py-2 text-right text-ink-mid tabular-nums">{s.visits}</td>
                    <td className="px-1 py-2 text-right text-ink-mid tabular-nums">{s.carts}</td>
                    <td className="px-1 py-2 text-right text-ink-mid tabular-nums">{s.orders}</td>
                    <td className="px-1 py-2 text-right text-ink tabular-nums">{s.cents ? formatPrice(s.cents) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-[15px] text-ink-dim">No visits yet.</p>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="When people browse (Beirut time)">
          <Bars
            values={i.when.hours}
            labels={hourLabels}
            best={i.visits ? `Busiest hour: ${fmtHour(bestHour)}. Post a little before.` : "No visits yet."}
          />
        </Card>
        <Card title="Busiest days">
          <Bars
            values={i.when.weekdays}
            labels={dayNames}
            best={i.visits ? `Busiest day: ${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][bestDay]}.` : "No visits yet."}
          />
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Who buys" note={i.buyers.orders ? `${i.buyers.repeat} of ${i.buyers.orders} orders from customers who ordered before.` : undefined}>
          <Rows rows={i.buyers.areas.map(([a, n]) => [a, `${n} orders`])} empty="No orders yet." />
        </Card>
        <Card title="How they pay">
          <Rows rows={i.buyers.payments.map(([a, n]) => [a, pct(n, i.buyers.orders)])} empty="No orders yet." />
        </Card>
        <Card title="Names & numbers printed">
          <Rows rows={i.buyers.prints.map(([a, n]) => [a, `${n}×`])} empty="No printed shirts yet." />
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Would rather ask">
          <Rows
            rows={[
              ["Tapped WhatsApp", String(i.asks.whatsapp)],
              ["Opened the size guide", String(i.asks.sizeGuide)],
            ]}
            empty=""
          />
        </Card>
        <Card title="Where they are">
          <Rows rows={i.places.map(([a, n]) => [a, String(n)])} empty="No visits yet." />
        </Card>
        <Card title="On what">
          <Rows rows={i.devices.map(([a, n]) => [a, pct(n, i.visits)])} empty="No visits yet." />
        </Card>
      </div>

      <Card title="Shop health">
        {!i.health.errors.length && !i.health.notFound.length && !i.health.slow.some((s) => s.avgMs > 3000) ? (
          <p className="text-[15px] text-ink">All good — no failed checkouts, no broken links, pages load fast.</p>
        ) : (
          <div className="grid gap-6 sm:grid-cols-3">
            <div>
              <p className="mb-2 text-[14px] font-medium text-ink">Checkout problems</p>
              <Rows rows={i.health.errors.map(([m, n]) => [m, `${n}×`])} empty="None." />
            </div>
            <div>
              <p className="mb-2 text-[14px] font-medium text-ink">Broken links followed</p>
              <Rows rows={i.health.notFound.map(([p, n]) => [p, `${n}×`])} empty="None." />
            </div>
            <div>
              <p className="mb-2 text-[14px] font-medium text-ink">Load time (Android)</p>
              <Rows rows={i.health.slow.map((s) => [s.path, `${(s.avgMs / 1000).toFixed(1)} s`])} empty="No data yet." />
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

// ── tagged links ──────────────────────────────────────────────────────

const CHANNELS: { id: string; label: string }[] = [
  { id: "ig-bio", label: "Instagram bio" },
  { id: "ig-story", label: "Instagram story" },
  { id: "ig-post", label: "Instagram post" },
  { id: "wa-status", label: "WhatsApp status" },
  { id: "wa-group", label: "WhatsApp group" },
  { id: "tiktok", label: "TikTok" },
  { id: "fb", label: "Facebook" },
  { id: "other", label: "Other" },
];

function LinkMaker({ data, onClose, onToast }: { data: AdminSnapshot; onClose: () => void; onToast: (t: ToastState) => void }) {
  const [channel, setChannel] = useState("ig-story");
  const [name, setName] = useState(() =>
    new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" }).replace(" ", "").toLowerCase(),
  );
  const [page, setPage] = useState("/");
  const tag = [channel, name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")].filter(Boolean).join("-");
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const link = `${origin}${page}?from=${tag}`;
  const live = data.products.filter((p) => !p.deleted && !p.hidden);
  // Only places that exist in the shop: a team or category with no product has no page.
  const places = [
    ...data.teams.filter((t) => live.some((p) => p.team === t.handle)),
    ...data.categories.filter((c) => live.some((p) => (p.categories ?? autoCategories(p, data.rules)).includes(c.handle))),
  ];

  return (
    <Sheet label="Make a link" width="narrow" onClose={onClose}>
      <header className="flex h-16 shrink-0 items-center gap-1 border-b border-hairline pr-3 pl-1 sm:pl-2">
        <IconButton label="Close" onClick={onClose}>
          <IconClose className="h-6 w-6" />
        </IconButton>
        <h2 className="text-[18px] font-medium text-ink">Make a link</h2>
      </header>
      <div className="flex-1 space-y-8 overflow-y-auto px-4 py-6 sm:px-6" data-lenis-prevent>
        <section>
          <Label>Where will you post it?</Label>
          <div className="flex flex-wrap gap-2">
            {CHANNELS.map((c) => (
              <button
                key={c.id}
                type="button"
                aria-pressed={channel === c.id}
                onClick={() => setChannel(c.id)}
                className={cn(
                  "h-11 border px-4 text-[15px] font-medium transition-colors",
                  channel === c.id ? "border-ink bg-ink text-ground" : "border-ink/25 bg-surface text-ink hover:border-ink",
                )}
              >
                {c.label}
              </button>
            ))}
          </div>
        </section>
        <section>
          <Label>Give it a short name</Label>
          <input
            className={inputClass}
            value={name}
            maxLength={24}
            placeholder="e.g. dec7, messi-drop"
            onChange={(e) => setName(e.target.value)}
          />
          <p className="mt-2 text-[14px] text-ink-dim">So you can tell this post from the others in Insights.</p>
        </section>
        <section>
          <Label>Where should it open?</Label>
          <select className={cn(inputClass, "appearance-none")} value={page} onChange={(e) => setPage(e.target.value)}>
            <option value="/">The shop&apos;s home page</option>
            <optgroup label="A shirt or item">
              {live.map((p) => (
                <option key={p.handle} value={`/product/${p.handle}`}>
                  {p.title}
                </option>
              ))}
            </optgroup>
            <optgroup label="A team or category">
              {places.map((c) => (
                <option key={c.handle} value={`/collection/${c.handle}`}>
                  {c.title}
                </option>
              ))}
            </optgroup>
          </select>
        </section>
        <section>
          <Label>Your link</Label>
          <p className="border border-ink/25 bg-surface p-4 text-[16px] break-all text-ink">{link}</p>
          <p className="mt-2 text-[14px] text-ink-dim">
            Shows up in Insights as <b className="font-medium text-ink">🔗 {tag}</b>. The tag comes off the address once
            someone opens it, so people who share it on don&apos;t count as this post.
          </p>
        </section>
      </div>
      <footer className="flex shrink-0 gap-2 border-t border-hairline px-4 py-3 sm:px-6">
        <Button
          tone="primary"
          size="lg"
          className="w-full"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(link);
              onToast({ text: "Link copied. Paste it in your post." });
            } catch {
              onToast({ text: "Couldn't copy — press and hold the link to copy it." });
            }
          }}
        >
          Copy link
        </Button>
      </footer>
    </Sheet>
  );
}
