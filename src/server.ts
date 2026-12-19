import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { loadCatalog } from "./data/catalog.js";
import { chat, confirm, orders, review } from "./agent/session.js";
import { runEval, runAllEval } from "./eval/run.js";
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
  return c.json(await chat(cat, ai, sessionId, message.slice(0, 2000), today(), customerId ? customers.get(customerId) : undefined, faceFromInput(face)));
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
  return c.json(confirm(cat, sessionId, Number(index) || 0, today()));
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
  if (pin && Buffer.byteLength(pin) === Buffer.byteLength(STAFF_PIN) && timingSafeEqual(Buffer.from(pin), Buffer.from(STAFF_PIN))) return null;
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
  return c.json(review(cat, c.req.param("id"), action, `${(reviewer ?? "optician").slice(0, 40)} (staff PIN)`, today()));
});

app.post("/api/eval/run", async (c) => {
  const { file, useAi } = await c.req.json<{ file?: string; useAi?: boolean }>().catch(() => ({ file: undefined, useAi: false }));
  if (file === "all") return c.json(await runAllEval(process.env.EVAL_TODAY ?? "2026-12-19", useAi ? ai : null));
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
