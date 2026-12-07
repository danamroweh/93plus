// Visit counting end to end against a running server: a phone arrives from a
// tagged Instagram story link, browses, searches, hits a sold-out size, adds
// to cart, orders, follows a broken link, taps WhatsApp — then the editor's
// Visitors room and Insights are read back. Also checks the editor's own
// browser is never counted.
// usage: node visitors.cjs <base> <outdir>   (reads ADMIN_PASSWORD from .env.local)
const { chromium, devices } = require("/Users/hadim/moodboard/node_modules/playwright");
const fs = require("node:fs");
const path = require("node:path");

const base = process.argv[2] || "http://localhost:3093";
const outDir = process.argv[3] || ".";
const root = path.join(__dirname, "../..");
const password = fs.readFileSync(path.join(root, ".env.local"), "utf8").match(/^ADMIN_PASSWORD=(.*)$/m)[1].trim();
const seen = () => localStorage.setItem("93plus:preloaded", String(Date.now()));
const log = (s) => console.log(s);

(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  const errs = [];

  // ── a customer's phone ──
  const ctx = await b.newContext({ ...devices["iPhone 13"] });
  await ctx.addInitScript(seen);
  await ctx.route(/wa\.me|whatsapp\.com/, (r) => r.abort());
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errs.push(String(e)));

  await p.goto(base + "/?from=ig-story-dec7", { waitUntil: "load" });
  await p.waitForTimeout(1500);
  log(`tag taken off the address: ${!p.url().includes("from=")} (${p.url()})`);

  // search: one with nothing, one with results
  await p.getByRole("button", { name: /search/i }).first().click();
  await p.getByRole("searchbox").or(p.locator('input[type="search"]')).first().fill("napoli");
  await p.waitForTimeout(1600);
  await p.getByRole("searchbox").or(p.locator('input[type="search"]')).first().fill("barca");
  await p.waitForTimeout(1600);
  await p.keyboard.press("Escape");

  await p.goto(base + "/product/real-madrid-home-26-27", { waitUntil: "load" });
  await p.waitForTimeout(800);
  await p.getByRole("button", { name: "M", exact: true }).click({ force: true }); // sold out (set in .data first)
  await p.getByRole("button", { name: "L", exact: true }).click();
  await p.getByRole("button", { name: "Add to cart" }).first().click();
  const cart = p.getByRole("dialog", { name: "Cart" });
  await cart.getByText("Real Madrid Home 26/27").first().waitFor({ timeout: 10000 });
  await cart.getByText("Checkout →").click();
  await p.getByPlaceholder("71 123 456").fill("71 000 222");
  await p.getByLabel("Name").fill("Visit Test");
  await p.locator("select").first().selectOption({ index: 1 });
  await p.getByPlaceholder("Building, street, nearest landmark").fill("Test building, test street");
  await p.locator('input[name="payment"]').first().check({ force: true });
  await p.getByRole("button", { name: /Place order/ }).click();
  await p.getByText(/93-\d{4}-\d{4}/).first().waitFor({ timeout: 20000 });
  const number = (await p.getByText(/93-\d{4}-\d{4}/).first().innerText()).match(/93-\d{4}-\d{4}/)[0];
  log(`order placed → ${number}`);

  await p.goto(base + "/product/no-such-shirt", { waitUntil: "load" });
  await p.getByText("Offside.").waitFor();
  await p.waitForTimeout(2500);
  await p.goto(base + "/", { waitUntil: "load" });
  await p.waitForTimeout(800);
  await p.locator('a[href*="wa.me"]').first().click({ force: true }).catch(() => {});
  await p.waitForTimeout(3500);
  await ctx.close(); // flushes on pagehide

  const book = JSON.parse(fs.readFileSync(path.join(root, ".data/orders.json"), "utf8"));
  log(`order book has the source: ${book.orders.find((o) => o.number === number)?.source}`);

  // ── the editor ──
  const a = await b.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, userAgent: devices["Desktop Chrome"].userAgent });
  await a.addInitScript(seen);
  const ap = await a.newPage();
  ap.on("pageerror", (e) => errs.push(String(e)));
  await ap.goto(base + "/admin", { waitUntil: "networkidle" });
  await ap.getByRole("textbox", { name: "Password" }).fill(password);
  await ap.getByRole("button", { name: "Open" }).click();
  await ap.getByRole("heading", { name: "Products" }).waitFor({ timeout: 30000 });

  // the editor's own shop visit must not count
  const before = JSON.parse(fs.readFileSync(path.join(root, ".data/track/live.json"), "utf8")).sessions.length;
  const shop = await a.newPage();
  await shop.goto(base + "/product/barcelona-home-26-27", { waitUntil: "load" });
  await shop.waitForTimeout(3000);
  await shop.close();
  const after = JSON.parse(fs.readFileSync(path.join(root, ".data/track/live.json"), "utf8")).sessions.length;
  log(`editor's own browsing counted: ${after !== before} (${before} → ${after} visits)`);

  await ap.getByRole("navigation", { name: "Rooms" }).getByRole("button", { name: /Visitors/ }).click();
  await ap.getByText(/on the shop now/).waitFor();
  await ap.waitForTimeout(800);
  await ap.screenshot({ path: `${outDir}/v1-live.png` });
  const live = await ap.locator("main li").first().innerText();
  log(`live list, newest visit:\n  ${live.replace(/\n+/g, " | ")}`);

  await ap.getByRole("radio", { name: "Insights" }).click();
  await ap.getByText("Where people drop off").waitFor({ timeout: 20000 });
  await ap.waitForTimeout(500);
  await ap.screenshot({ path: `${outDir}/v2-insights.png`, fullPage: true });
  const text = await ap.locator("main").innerText();
  const grab = (label) => {
    const i = text.toLowerCase().indexOf(label.toLowerCase());
    return i === -1 ? "(missing)" : text.slice(i, i + 160).replace(/\n+/g, " | ");
  };
  for (const l of ["Where people drop off", "Searched, found nothing", "Tapped a sold-out size", "Which posts sell", "Would rather ask", "Shop health"])
    log(`${grab(l)}`);

  // alerts sheet + make a link
  await ap.getByRole("button", { name: "More" }).click();
  await ap.getByRole("button", { name: /Alerts on this phone/ }).click();
  await ap.waitForTimeout(1500);
  log(`alerts sheet → "${(await ap.getByRole("dialog", { name: "Alerts on this phone" }).innerText()).replace(/\n+/g, " | ").slice(0, 200)}"`);
  await ap.screenshot({ path: `${outDir}/v3-alerts.png` });
  await ap.keyboard.press("Escape");
  await ap.getByRole("button", { name: "Make a link" }).click();
  await ap.waitForTimeout(500);
  log(`link maker → ${(await ap.getByRole("dialog", { name: "Make a link" }).locator("p.break-all").innerText())}`);
  await ap.screenshot({ path: `${outDir}/v4-link.png` });

  const sw = await ap.request.get(base + "/admin-sw.js");
  const mf = await ap.request.get(base + "/admin.webmanifest");
  log(`service worker ${sw.status()} · manifest ${mf.status()} · editor links manifest: ${(await ap.content()).includes("admin.webmanifest")}`);

  // phone view of the Visitors room
  const ph = await b.newContext({ ...devices["iPhone 13"] });
  await ph.addCookies(await a.cookies());
  const pp = await ph.newPage();
  await pp.goto(base + "/admin#visitors", { waitUntil: "networkidle" });
  await pp.getByText(/on the shop now/).waitFor();
  await pp.waitForTimeout(800);
  await pp.screenshot({ path: `${outDir}/v5-phone-live.png` });

  log(`console errors: ${errs.length ? [...new Set(errs)].slice(0, 5).join(" | ") : "none"}`);
  await b.close();
})().catch((e) => {
  console.error("FAILED:", e.message.split("\n").slice(0, 6).join("\n"));
  process.exit(1);
});
