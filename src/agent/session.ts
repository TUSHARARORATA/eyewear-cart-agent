import { randomUUID } from "node:crypto";
import { Catalog, Face, GateResult, Intent } from "../types.js";
import { Turn, runTurn, runTurnAI } from "./agent.js";
import { LlmClient } from "../ai/llm.js";
import { Customer } from "../data/customers.js";
import { evaluate } from "../gate/gate.js";
import { Option } from "../cart/build.js";

/** Codes the shopper can answer themselves; anything else risky goes to an optician or store lead. */
export const SHOPPER_CODES = new Set(["city_missing", "rx_missing", "rx_axis_missing", "rx_axis_invalid", "pd_implausible", "size_unknown"]);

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

interface Session { id: string; intent?: Intent; turns: Turn[] }

const MAX_SESSIONS = 5000;
const sessions = new Map<string, Session>();
export const orders: Order[] = [];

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
  const s = session(sessionId);
  const t = client ? await runTurnAI(cat, client, message, today, s.intent, customer, face) : runTurn(cat, message, today, s.intent, customer, face);
  s.intent = t.intent;
  s.turns.push(t);
  return { ...t, sessionId: s.id };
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
  const gate = evaluate(t.intent, opt.cart, cat, today);
  const needsReview = gate.decision === "ask" && gate.codes.some((c) => !SHOPPER_CODES.has(c));
  const status: Order["status"] = gate.decision === "approve" ? "placed" : needsReview ? "waiting_approval" : "rejected";
  const order: Order = { id: `ORD-${orders.length + 1001}`, sessionId, option: opt, intent: t.intent, gate, status, at: new Date().toISOString() };
  if (status === "placed") reserve(cat, opt);
  orders.push(order);
  return order;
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
  if (action === "approve" && gate.decision === "decline") return { error: `cannot approve: ${gate.message}` };
  o.status = action === "approve" ? "placed" : "rejected";
  o.reviewer = reviewer;
  o.gate = gate;
  if (o.status === "placed") reserve(cat, o.option);
  return o;
}
