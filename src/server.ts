import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { loadCatalog } from "./data/catalog.js";
import { chat, confirm, orders, review, touched } from "./agent/session.js";
import { Monitor } from "./agent/monitor.js";
import { mkdirSync } from "node:fs";
import { runEval } from "./eval/run.js";
import { evalFile } from "./eval/files.js";
import { ASK_THRESHOLD, CONCERN_WEIGHTS, RX_LIMITS } from "./gate/gate.js";
import { FACTORS, FACTORS_WITH_FACE } from "./cart/build.js";
import { STYLE_WEIGHTS } from "./style/style.js";
import { FIT_MM, faceFromInput } from "./style/face.js";
import { randomInt, timingSafeEqual } from "node:crypto";
import { MODELS, defaultClient, provider, setting } from "./ai/llm.js";
import { loadCustomers } from "./data/customers.js";

const app = new Hono();
const cat = loadCatalog();
const ai = defaultClient();
const customers = loadCustomers(cat.byId);
const today = () => process.env.TODAY ?? new Date().toISOString().slice(0, 10);
const CAPTURED = "evals/captured.json";
const monitor = new Monitor();

/** Orders and shopper memory survive a restart (runs/ is git-ignored: it holds prescriptions). */
const STATE = "runs/state.json";
if (existsSync(STATE)) {
  const saved = JSON.parse(readFileSync(STATE, "utf8"));
  for (const m of saved.customers ?? []) {
    const c = customers.get(m.id);
    if (c) { Object.assign(c, { purchases: m.purchases, lastRx: m.lastRx, city: m.city }); touched.add(c); }
  }
  orders.push(...(saved.orders ?? []));
  console.log(`Restored ${orders.length} orders and ${touched.size} shopper memories from ${STATE}`);
}
function saveState() {
  mkdirSync("runs", { recursive: true });
  const mem = [...touched].map((c) => ({ id: c.id, purchases: c.purchases, lastRx: c.lastRx, city: c.city }));
  writeFileSync(STATE, JSON.stringify({ savedAt: new Date().toISOString(), orders, customers: mem }));
}

app.get("/", (c) => c.html(readFileSync("public/index.html", "utf8")));
app.get("/face.js", (c) => c.body(readFileSync("public/face.js", "utf8"), 200, { "content-type": "text/javascript; charset=utf-8" }));

app.get("/api/impact", (c) => c.json(existsSync("docs/data/returns-impact.json") ? JSON.parse(readFileSync("docs/data/returns-impact.json", "utf8")) : null));
app.get("/api/info", (c) => c.json({
  products: cat.products.length, stores: cat.stores.length - 1, source: cat.source, today: today(),
  ai: ai ? { on: true, provider: provider(), models: MODELS } : { on: false, why: "no OpenAI or Bedrock key; running on rules" },
  config: { CONCERN_WEIGHTS, ASK_THRESHOLD, RX_LIMITS, FACTORS, FACTORS_WITH_FACE, STYLE_WEIGHTS, FIT_MM },
}));

app.post("/api/chat", async (c) => {
  const { sessionId, message, customerId, face } = await c.req.json<{ sessionId?: string; message: string; customerId?: string; face?: unknown }>();
  if (!message?.trim()) return c.json({ error: "empty message" }, 400);
  const client = ai && !monitor.fallback() ? ai : null;
  const t = await chat(cat, client, sessionId, message.slice(0, 2000), today(), customerId ? customers.get(customerId) : undefined, faceFromInput(face));
  if (client) monitor.record({ ms: t.totalMs, costPaise: t.costPaise, degraded: t.trace.some((x) => /degraded/.test(`${x.step} ${x.detail ?? ""}`)), noCart: !t.options.length && !t.questions.length });
  if (ai && !client) t.trace.unshift({ step: "monitor: AI reader paused (code)", ms: 0, costPaise: 0, detail: monitor.status().reason ?? "safe fallback" });
  return c.json(t);
});

/** A few returning shoppers (synthetic) to demo memory and the stylist: one per face shape, most orders first. */
const demoShoppers = (() => {
  const all = [...customers.values()].filter((x) => x.lastRx && x.lastRx.rx.sphRight !== 0 && x.lastRx.rx.sphRight > -6)
    .sort((a, b) => b.purchases.length - a.purchases.length || a.id.localeCompare(b.id));
  const picked = new Map<string, (typeof all)[number]>();
  for (const x of all) {
    const k = `${x.face?.shape}|${x.face?.gender}`;
    if (!picked.has(k)) picked.set(k, x);
    if (picked.size >= 8) break;
  }
  return [...picked.values()];
})();
app.get("/api/customers", (c) => c.json(demoShoppers.map((x) => ({
  id: x.id, name: x.name, orders: x.purchases.length, lastRxDate: x.lastRx?.date, usualSize: x.usualSize, city: x.city, face: x.face,
}))));

app.post("/api/confirm", async (c) => {
  const { sessionId, index } = await c.req.json<{ sessionId: string; index: number }>();
  const o = confirm(cat, sessionId, Number(index) || 0, today());
  if ("id" in o) saveState();
  return c.json(o);
});

/** Orders hold prescriptions, and only staff may approve. A shopper's browser never has the PIN. */
const STAFF_PIN = setting("STAFF_PIN") ?? String(100000 + randomInt(900000));
const badPins: number[] = [];
const MAX_BAD_PINS_PER_MINUTE = 5;
/** null when the PIN is right; otherwise the response to send. Wrong guesses are limited per minute. */
function staffCheck(pin: string | undefined): { body: { error: string }; status: 401 | 429 } | null {
  const now = Date.now();
  while (badPins.length && now - badPins[0] > 60000) badPins.shift();
  if (badPins.length >= MAX_BAD_PINS_PER_MINUTE) return { body: { error: "too many wrong PINs; try again in a minute" }, status: 429 };
  if (pin && pin.length === STAFF_PIN.length && timingSafeEqual(Buffer.from(pin), Buffer.from(STAFF_PIN))) return null;
  if (pin) badPins.push(now);
  return { body: { error: "staff only: an optician or store lead must sign in with the staff PIN" }, status: 401 };
}

app.get("/api/orders", (c) => {
  const no = staffCheck(c.req.header("x-staff-pin"));
  return no ? c.json(no.body, no.status) : c.json(orders.slice().reverse());
});

app.post("/api/orders/:id/review", async (c) => {
  const no = staffCheck(c.req.header("x-staff-pin"));
  if (no) return c.json(no.body, no.status);
  const { action, reviewer } = await c.req.json<{ action: "approve" | "reject"; reviewer?: string }>();
  const r = review(cat, c.req.param("id"), action, `${(reviewer ?? "optician").slice(0, 40)} (staff PIN)`, today());
  saveState();
  return c.json(r);
});

app.get("/api/monitor", (c) => c.json(monitor.status()));

// Product photos for the try-on. Lenskart's image host sends no CORS header, so the browser can't
// read the pixels to clear the folded arms behind the lenses; this relays images from that host only.
const images = new Map<string, ArrayBuffer>();
app.get("/api/img", async (c) => {
  let url: URL;
  try { url = new URL(c.req.query("u") ?? ""); } catch { return c.text("bad url", 400); }
  if (url.protocol !== "https:" || !/^static\d*\.lenskart\.com$/.test(url.hostname)) return c.text("not allowed", 400);
  let body = images.get(url.href);
  if (!body) {
    const r = await fetch(url.href, { signal: AbortSignal.timeout(8000) }).catch(() => null);
    if (!r?.ok || !r.headers.get("content-type")?.startsWith("image/")) return c.text("unavailable", 502);
    body = await r.arrayBuffer();
    if (images.size > 300) images.clear();
    images.set(url.href, body);
  }
  return c.body(body, 200, { "content-type": "image/jpeg", "cache-control": "public, max-age=86400" });
});
/** Staff drill: feed the monitor failing turns to show the switch to rules, then reset. */
app.post("/api/monitor/:act", (c) => {
  const no = staffCheck(c.req.header("x-staff-pin"));
  if (no) return c.json(no.body, no.status);
  if (c.req.param("act") === "drill") for (let i = 0; i < 10; i++) monitor.record({ ms: 9000, costPaise: 0, degraded: true, noCart: false });
  else monitor.reset();
  return c.json(monitor.status());
});

app.post("/api/eval/run", async (c) => {
  const { file, useAi } = await c.req.json<{ file?: string; useAi?: boolean }>().catch(() => ({ file: undefined, useAi: false }));
  const f = evalFile(file);
  if (!existsSync(f)) return c.json({ error: "no cases yet" }, 404);
  return c.json(await runEval(f, process.env.EVAL_TODAY ?? "2026-12-19", useAi ? ai : null));
});

/** A failure seen live becomes a test case. */
app.post("/api/eval/capture", async (c) => {
  const k = await c.req.json<{ message?: string; turns?: string[]; expect: "cart" | "no_cart" | "ask" }>();
  if (!["cart", "no_cart", "ask"].includes(k.expect) || !(k.message || k.turns?.length)) return c.json({ error: "need message or turns, and expect" }, 400);
  const cases = existsSync(CAPTURED) ? JSON.parse(readFileSync(CAPTURED, "utf8")) : [];
  const said = k.turns?.length ? { turns: k.turns.slice(0, 10).map((x) => String(x).slice(0, 2000)) } : { message: String(k.message).slice(0, 2000) };
  cases.push({ id: `captured-${cases.length + 1}`, ...said, expect: k.expect });
  writeFileSync(CAPTURED, JSON.stringify(cases, null, 2));
  return c.json({ count: cases.length });
});

const port = Number(process.env.PORT ?? 8787);
serve({ fetch: app.fetch, port });
console.log(`Eyewear cart agent on http://localhost:${port}  (${cat.products.length} products, ${cat.source}; AI ${ai ? "on" : "off"})`);
if (!setting("STAFF_PIN")) console.log(`Staff PIN for the optician screen (this run only): ${STAFF_PIN}`);
