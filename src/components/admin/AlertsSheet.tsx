"use client";

import { useEffect, useState } from "react";
import {
  digestNowAction,
  pushKeyAction,
  pushStateAction,
  removePushAction,
  savePushAction,
  testPushAction,
} from "@/app/admin/actions";
import type { AlertKind } from "@/lib/push";
import { Button, IconButton, IconClose, Label, Sheet, Spinner, Switch, type ToastState } from "./parts";

/**
 * Alerts on this phone. The editor is a web app: on an iPhone it has to be
 * on the Home Screen first (Apple's rule), then one tap and "Allow".
 */

const KINDS: { kind: AlertKind; label: string; hint: string }[] = [
  { kind: "visitor", label: "Someone's on the shop", hint: "Once per visitor a day" },
  { kind: "cart", label: "Added to cart", hint: "Every time" },
  { kind: "order", label: "New order", hint: "Every time" },
  { kind: "digest", label: "Sunday summary", hint: "Sundays, 6 pm" },
];

type State = "loading" | "unsupported" | "install" | "blocked" | "off" | "on";

const SW = "/admin-sw.js";

function key(base64: string) {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function phoneName() {
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : "Computer";
  return os;
}

const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const installed = () =>
  window.matchMedia("(display-mode: standalone)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

export function AlertsSheet({ onClose, onToast }: { onClose: () => void; onToast: (t: ToastState) => void }) {
  const [state, setState] = useState<State>("loading");
  const [kinds, setKinds] = useState<AlertKind[]>(["visitor", "cart", "order", "digest"]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
      if (!supported) return setState(isIOS() && !installed() ? "install" : "unsupported");
      if (Notification.permission === "denied") return setState("blocked");
      const reg = await navigator.serviceWorker.register(SW, { scope: "/admin" });
      const sub = await reg.pushManager.getSubscription();
      if (!sub) return setState("off");
      const saved = await pushStateAction(sub.endpoint).catch(() => null);
      if (!saved) return setState("off");
      setKinds(saved);
      setState("on");
    })().catch(() => setState("unsupported"));
  }, []);

  async function subscription() {
    const reg = await navigator.serviceWorker.register(SW, { scope: "/admin" });
    await navigator.serviceWorker.ready;
    return reg.pushManager.getSubscription();
  }

  async function turnOn() {
    setBusy("on");
    setError(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "blocked" : "off");
        return;
      }
      const publicKey = await pushKeyAction();
      if (!publicKey) throw new Error("signed out");
      const reg = await navigator.serviceWorker.register(SW, { scope: "/admin" });
      await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key(publicKey) }));
      const res = await savePushAction(sub.toJSON(), kinds, phoneName());
      if (!res.ok) throw new Error(res.error);
      setState("on");
      await testPushAction(sub.endpoint);
      onToast({ text: "Alerts are on. A test one is on its way." });
    } catch (e) {
      setError(e instanceof Error && e.message !== "signed out" ? e.message : "Couldn't turn alerts on. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function setKind(kind: AlertKind, on: boolean) {
    const next = on ? [...new Set([...kinds, kind])] : kinds.filter((k) => k !== kind);
    setKinds(next);
    const sub = await subscription();
    if (sub) await savePushAction(sub.toJSON(), next, phoneName());
  }

  async function turnOff() {
    setBusy("off");
    try {
      const sub = await subscription();
      if (sub) {
        await removePushAction(sub.endpoint);
        await sub.unsubscribe();
      }
      setState("off");
      onToast({ text: "Alerts are off on this phone." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Sheet label="Alerts on this phone" width="narrow" onClose={onClose}>
      <header className="flex h-16 shrink-0 items-center gap-1 border-b border-hairline pr-3 pl-1 sm:pl-2">
        <IconButton label="Close" onClick={onClose}>
          <IconClose className="h-6 w-6" />
        </IconButton>
        <h2 className="text-[18px] font-medium text-ink">Alerts on this phone</h2>
      </header>

      <div className="flex-1 space-y-8 overflow-y-auto px-4 py-6 sm:px-6" data-lenis-prevent>
        {state === "loading" && (
          <p className="flex items-center gap-2 text-[16px] text-ink-dim">
            <Spinner /> Checking this phone…
          </p>
        )}

        {state === "install" && (
          <section>
            <p className="text-[20px] leading-snug font-medium text-ink">First, put the editor on your Home Screen.</p>
            <p className="mt-2 text-[16px] text-ink-dim">iPhones only send alerts from apps on the Home Screen.</p>
            <ol className="mt-5 space-y-3 text-[17px] text-ink">
              <li>1. Tap <b className="font-medium">Share</b> at the bottom of Safari (the square with the arrow).</li>
              <li>2. Tap <b className="font-medium">Add to Home Screen</b>, then <b className="font-medium">Add</b>.</li>
              <li>3. Open <b className="font-medium">93+ Editor</b> from your Home Screen and come back here.</li>
            </ol>
          </section>
        )}

        {state === "unsupported" && (
          <p className="text-[17px] text-ink">
            This browser can&apos;t show alerts. Open the editor in Safari (iPhone) or Chrome (Android) and add it to
            your Home Screen.
          </p>
        )}

        {state === "blocked" && (
          <p className="text-[17px] text-ink">
            Alerts are blocked for the editor. Turn them on in your phone&apos;s Settings → Notifications → 93+
            Editor, then come back here.
          </p>
        )}

        {(state === "off" || state === "on") && (
          <section>
            <Label>{state === "on" ? "This phone gets" : "Get alerts for"}</Label>
            <ul className="divide-y divide-ink/10 border-y border-ink/10">
              {KINDS.map((k) => (
                <li key={k.kind} className="flex min-h-16 items-center gap-4 py-2">
                  <span className="flex-1">
                    <span className="block text-[17px] text-ink">{k.label}</span>
                    <span className="block text-[14px] text-ink-dim">{k.hint}</span>
                  </span>
                  <Switch label={k.label} checked={kinds.includes(k.kind)} onChange={(v) => void setKind(k.kind, v)} />
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[14px] text-ink-dim">
              Visits from phones signed in to the editor never count — yours included.
            </p>
          </section>
        )}

        {error && <p className="text-[16px] font-medium text-ink">{error}</p>}

        {state === "on" && (
          <section className="space-y-2">
            <Button
              className="w-full"
              disabled={Boolean(busy)}
              onClick={async () => {
                setBusy("test");
                const sub = await subscription();
                const res = sub ? await testPushAction(sub.endpoint) : null;
                setBusy(null);
                onToast({ text: res?.ok ? "Test alert sent." : (res && !res.ok ? res.error : "Turn alerts on first.") });
              }}
            >
              {busy === "test" && <Spinner />} Send a test alert
            </Button>
            <Button
              className="w-full"
              disabled={Boolean(busy)}
              onClick={async () => {
                setBusy("digest");
                await digestNowAction();
                setBusy(null);
                onToast({ text: "This week's summary is on its way." });
              }}
            >
              {busy === "digest" && <Spinner />} Send this week&apos;s summary now
            </Button>
          </section>
        )}
      </div>

      {(state === "off" || state === "on") && (
        <footer className="flex shrink-0 justify-end gap-2 border-t border-hairline px-4 py-3 sm:px-6">
          {state === "on" ? (
            <Button tone="quiet" disabled={Boolean(busy)} onClick={turnOff}>
              {busy === "off" && <Spinner />} Turn off on this phone
            </Button>
          ) : (
            <Button tone="primary" size="lg" className="w-full" disabled={Boolean(busy) || !kinds.length} onClick={turnOn}>
              {busy === "on" && <Spinner />} Turn on alerts
            </Button>
          )}
        </footer>
      )}
    </Sheet>
  );
}
