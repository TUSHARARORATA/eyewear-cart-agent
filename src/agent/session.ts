import { randomUUID } from "node:crypto";
import { Catalog, Face, GateResult, Intent, fmtDay, fmtRs } from "../types.js";
import { parseIntent } from "../intent/parse.js";
import { SERVICE_REPLY, compareReply, pickReply, refineOf, serviceOf } from "./refine.js";
import { Turn, runTurn, runTurnAI } from "./agent.js";
import { LlmClient } from "../ai/llm.js";
import { Customer } from "../data/customers.js";
import { evaluate } from "../gate/gate.js";
import { Option } from "../cart/build.js";

/** Codes the shopper can answer themselves; anything else risky goes to an optician or store lead. */
export const SHOPPER_CODES = new Set(["city_missing", "rx_missing", "rx_axis_missing", "rx_axis_invalid", "rx_conflict", "deadline_past", "pd_implausible", "size_unknown"]);

export interface Order {
  id: string;
  sessionId: string;
  option: Option;
  intent: Intent;
  gate: GateResult;
  status: "placed" | "waiting_approval" | "rejected";
  reviewer?: string;
  note?: string;
  at: string;
}

interface Session { id: string; intent?: Intent; turns: Turn[]; customer?: Customer }

const MAX_SESSIONS = 5000;
const sessions = new Map<string, Session>();
export const orders: Order[] = [];
/** One order per quote: a double tap or a retried request returns the same order. */
const placedFor = new WeakMap<Option, Order>();

export function session(id?: string): Session {
  const key = id && sessions.has(id) ? id : id ?? randomUUID();
  if (!sessions.has(key)) {
    if (sessions.size >= MAX_SESSIONS) sessions.delete(sessions.keys().next().value!);
    sessions.set(key, { id: key, turns: [] });
  }
  const s = sessions.get(key)!;
  if (s.turns.length > 20) s.turns.splice(0, s.turns.length - 20);
  return s;
}

export async function chat(cat: Catalog, client: LlmClient | null, sessionId: string | undefined, message: string, today: string, customer?: Customer, face?: Face): Promise<Turn & { sessionId: string }> {
  let s = session(sessionId);
  // The demo may switch shopper profiles. Never inherit the previous person's cart or history.
  if (customer && s.turns.length && customer.id !== s.customer?.id) s = session();
  if (customer) s.customer = customer;
  const last = s.turns.at(-1);
  const said = parseIntent(message, today);
  const svc = serviceOf(message);
  if (svc === "after_sales" || (svc === "about" && !hasNewConstraints(said))) {
    const reply = SERVICE_REPLY[svc];
    const flagged = said.manipulation.length ? `; trick phrases noted: ${said.manipulation.length}` : "";
    const t: Turn = {
      ...emptyTurn(said), reply, questions: svc === "after_sales" ? [{ field: "support", text: "For your existing order, contact customer care or a Lenskart store with your order number.", options: [] }] : [], suggestions: svc === "after_sales" ? ["Use my camera to find frames that suit my face"] : ["Suggest frames that suit my face"],
      trace: [{ step: `service: ${svc} (code)`, ms: 0, costPaise: 0, detail: `not a shopping request; answered without search or model${flagged}` }], totalMs: 0, costPaise: 0,
    };
    s.turns.push(t);
    return { ...t, sessionId: s.id };
  }
  // A compare/price shortcut is safe only when the shopper has not also changed a constraint.
  // Otherwise rebuild the cart against the new intent, never return the old quote.
  const r = last?.options.length && s.intent && said.manipulation.length === 0 && !hasNewConstraints(said) ? refineOf(message) : null;
  if (last && (r === "compare" || r === "pick")) {
    const hasCity = !!last.intent.city;
    const reply = r === "compare" ? compareReply(last.options, hasCity) : pickReply(last.options, hasCity);
    const step = { step: `stylist: ${r} (code)`, ms: 0, costPaise: 0, detail: reply.slice(0, 120) };
    const t: Turn = { ...last, reply, suggestions: r === "compare" ? ["Which one would you pick for me?"] : [], trace: [step], totalMs: 0, costPaise: 0 };
    s.turns.push(t);
    return { ...t, sessionId: s.id };
  }
  const before = s.intent;
  const at = positionOf(message);
  const priced = (r === "cheaper" || r === "premium") && last?.chosen && s.intent ? (at != null ? last.options[at] ?? last.chosen : last.chosen) : null;
  if (s.intent && (said.budget != null || !priced)) s.intent = { ...s.intent, priceBelow: undefined, priceAbove: undefined };
  if (priced && s.intent) {
    const total = priced.cart.total;
    s.intent = { ...s.intent, kind: s.intent.kind ?? priced.product.kind, priceBelow: r === "cheaper" ? total : undefined, priceAbove: r === "premium" ? total : undefined };
  }
  const t = client ? await runTurnAI(cat, client, message, today, s.intent, s.customer, face) : runTurn(cat, message, today, s.intent, s.customer, face);
  if (priced && last && !t.options.length) {
    const reply = r === "cheaper"
      ? `${fmtRs(priced.cart.total)} is already the lowest price I can find for this look. These are still your best options; tell me a colour or shape to see others.`
      : `Nothing pricier than ${fmtRs(priced.cart.total)} matches all your rules right now. These are still your best options; try a different colour or shape.`;
    const keep: Turn = { ...last, reply, suggestions: ["Compare the first two"], trace: [{ step: `stylist: ${r} than ${fmtRs(priced.cart.total)} (code)`, ms: 0, costPaise: 0, detail: "nothing in that price window; kept the carts on screen" }, ...t.trace], totalMs: t.totalMs, costPaise: t.costPaise };
    s.turns.push(keep);
    return { ...keep, sessionId: s.id };
  }
  const changed = before ? changes(before, t.intent) : "";
  const placed = last?.options.map((o) => placedFor.get(o)).find((o) => o && o.status !== "rejected");
  if (changed) t.reply = `Changed: ${changed}. ${placed ? `${placed.id} is already ${placed.status === "placed" ? "placed" : "with staff"} and stays as it is; this is a new quote. ` : ""}${t.reply}`;
  const notes = [...(said.notes ?? [])];
  if (said.wantedCode && !cat.offers.some((o) => o.id.toUpperCase() === said.wantedCode)) {
    notes.push(`${said.wantedCode} isn't a valid code here.${cat.offers.length ? ` Offers I can apply: ${cat.offers.map((o) => o.id).join(", ")}; the best one is added to your cart by itself.` : ""}`);
  }
  const other = message.match(NOT_CARRIED);
  if (other) notes.push(`We don't sell ${other[0].replace(/\b\w/g, (c) => c.toUpperCase())} here, so these are the closest styles from the Lenskart range.`);
  if (!said.wantedCode && HAGGLE.test(message)) {
    notes.push("Prices are fixed by Lenskart; I already apply the best real offer to each cart, shown on the card.");
  }
  if (notes.length) t.reply = `${notes.join(" ")} ${t.reply}`;
  if (priced) t.trace.unshift({ step: `stylist: ${r} than ${fmtRs(priced.cart.total)} (code)`, ms: 0, costPaise: 0, detail: "price window set from the cart on screen" });
  s.intent = t.intent;
  s.turns.push(t);
  return { ...t, sessionId: s.id };
}

function hasNewConstraints(i: Intent): boolean {
  return !!(i.city || i.cityAsked || i.deadline || i.rx || i.rxConflict || i.needsPowerLens ||
    i.budget != null || i.kind || i.gender || i.size || i.colors.length || i.shapes.length ||
    i.frameTypes.length || i.addOns.length || i.brands?.length || i.materials?.length ||
    i.avoidMetal || i.progressive || i.wantedCode ||
    /\b(?:any|koi bhi) (?:colou?r|shade|rang|shape|style|brand|material)\b|\b(?:no|without|remove|mat)\s+(?:blue[ -]?cut|anti[ -]?glare|photochromic|thin|power|sunglasses|metal)\b/i.test(i.raw));
}

const NOT_CARRIED = /\b(ray[- ]?ban|oakley|gucci|prada|tom ford|persol|carrera|versace|dior|titan eye\+?|specsmakers)\b/i;
const HAGGLE = /\b\d{1,2}\s*%\s*(off|discount)|\b(discount|chhoot|chhut)\s+(do|dedo|de do|please|chahiye|milega|kar)|\bbest price\b|\bkam kar(o|do)\b|\bnegotiat/i;

/** "the second one" / "doosra" -> 1. */
function positionOf(message: string): number | null {
  const m = message.toLowerCase().match(/\b(first|1st|pehla|pehle|second|2nd|doosra|dusra|third|3rd|teesra|tisra)\b|\bnumber\s*([123])\b|#([123])\b/);
  if (!m) return null;
  if (m[2] ?? m[3]) return Number(m[2] ?? m[3]) - 1;
  return /first|1st|pehl/.test(m[1]) ? 0 : /second|2nd|doosra|dusra/.test(m[1]) ? 1 : 2;
}

const emptyTurn = (intent: Intent): Turn => ({
  intent, questions: [], options: [], chosen: null, reply: "", suggestions: [], build: { misses: [], nearest: [], considered: 0 }, trace: [], totalMs: 0, costPaise: 0,
});

/** What a follow-up changed, in the shopper's words: "colour to blue, city to Mumbai". */
export function changes(a: Intent, b: Intent): string {
  const out: string[] = [];
  const list = (x: string[]) => x.join(" or ") || "any";
  if (list(a.colors) !== list(b.colors)) out.push(`colour to ${list(b.colors)}`);
  if (list(a.shapes) !== list(b.shapes)) out.push(`shape to ${list(b.shapes)}`);
  if (a.kind && b.kind && a.kind !== b.kind) out.push(`now showing ${b.kind === "sunglasses" ? "sunglasses" : "eyeglasses"}`);
  if (a.city !== b.city && b.city) out.push(`city to ${b.city}`);
  if (a.budget !== b.budget && b.budget != null) out.push(`budget to ${fmtRs(b.budget)}`);
  if (a.deadline !== b.deadline && b.deadline) out.push(`needed by ${fmtDay(b.deadline)}`);
  const added = b.addOns.filter((x) => !a.addOns.includes(x));
  const removed = a.addOns.filter((x) => !b.addOns.includes(x));
  if (added.length) out.push(`added ${added.join(", ")}`);
  if (removed.length) out.push(`removed ${removed.join(", ")}`);
  if (JSON.stringify(a.rx) !== JSON.stringify(b.rx) && b.rx) out.push("power updated");
  return out.join(", ");
}

/**
 * Locked quote: the client sends only which option it wants. The cart comes from the server,
 * and the gate runs again now, because stock and dates may have moved since the quote.
 */
export function confirm(cat: Catalog, sessionId: string, index: number, today: string): Order | { error: string } {
  const s = sessions.get(sessionId);
  const t = s?.turns.at(-1);
  const opt = t?.options[index];
  if (!s || !t || !opt) return { error: "nothing to confirm" };
  const already = placedFor.get(opt);
  if (already && already.status !== "rejected") return already;
  const gate = evaluate(t.intent, opt.cart, cat, today);
  const needsReview = gate.decision === "ask" && gate.results.every((r) => r.verdict !== "unknown") &&
    gate.codes.some((c) => !SHOPPER_CODES.has(c));
  const status: Order["status"] = gate.decision === "approve" ? "placed" : needsReview ? "waiting_approval" : "rejected";
  const order: Order = { id: `ORD-${orders.length + 1001}`, sessionId, option: opt, intent: t.intent, gate, status, at: new Date().toISOString() };
  if (status === "placed") { reserve(cat, opt); rememberOrder(s.customer, order, today); }
  orders.push(order);
  placedFor.set(opt, order);
  return order;
}

/** A placed order joins the shopper's history, so the next chat can say "same power as last time". */
export function rememberOrder(c: Customer | undefined, o: Order, today: string): void {
  if (!c) return;
  const p = o.option.product;
  c.purchases.unshift({ date: today, productId: p.id, shape: p.shape, color: p.color, size: p.size });
  if (o.intent.rx && !o.intent.rxFrom) c.lastRx = { rx: o.intent.rx, date: today };
  if (o.intent.city) c.city = o.intent.city;
}

function reserve(cat: Catalog, opt: Option) {
  for (const l of opt.cart.lines) {
    const m = cat.stock.get(l.productId);
    if (m) m.set(l.storeId, Math.max(0, (m.get(l.storeId) ?? 0) - 1));
  }
}

/** Human decision on a held order. The gate still runs: a person can approve a concern, never a broken rule. */
export function review(cat: Catalog, id: string, action: "approve" | "reject", reviewer: string, today: string): Order | { error: string } {
  const o = orders.find((x) => x.id === id);
  if (!o || o.status !== "waiting_approval") return { error: "no such order waiting" };
  const gate = evaluate(o.intent, o.option.cart, cat, today);
  if (action === "approve" && (gate.decision === "decline" || gate.results.some((r) => r.verdict === "unknown"))) {
    return { error: `cannot approve: ${gate.message}` };
  }
  o.status = action === "approve" ? "placed" : "rejected";
  o.reviewer = reviewer;
  o.gate = gate;
  if (o.status === "placed") { reserve(cat, o.option); rememberOrder(sessions.get(o.sessionId)?.customer, o, today); }
  return o;
}
