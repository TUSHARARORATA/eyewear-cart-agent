import { Catalog, Face, GateResult, Intent, fmtDay, fmtRs } from "../types.js";
import { mergeIntent, parseIntent } from "../intent/parse.js";
import { BuildResult, Option, buildCarts, chooseLens } from "../cart/build.js";
import { bestShapes } from "../style/style.js";
import { evaluate, rxBlockers } from "../gate/gate.js";
import { LlmClient } from "../ai/llm.js";
import { understand } from "../ai/understand.js";
import { Customer } from "../data/customers.js";
import { recall } from "./memory.js";

export interface Step {
  step: string;
  ms: number;
  /** Paise spent on model calls in this step. Rules steps cost 0. */
  costPaise: number;
  detail: string;
}

export interface Question {
  field: "city" | "rx" | "support";
  text: string;
  options: string[];
}

export interface Turn {
  intent: Intent;
  questions: Question[];
  options: (Option & { gate: GateResult })[];
  chosen: (Option & { gate: GateResult }) | null;
  /** Plain answer for the shopper. */
  reply: string;
  /** Quick replies the salesman offers next; each is a message the parser understands. */
  suggestions: string[];
  /** A trick was found in the message: whatever happens, a person reviews it. */
  heldForReview?: boolean;
  /** Reason codes that stopped the turn before any cart was built. */
  blockedBy?: string[];
  build: Pick<BuildResult, "misses" | "nearest" | "considered">;
  trace: Step[];
  totalMs: number;
  costPaise: number;
}

/** At most two questions, only for facts that decide whether a cart can exist. */
export function questionsFor(i: Intent): Question[] {
  const q: Question[] = [];
  if (!i.city) {
    q.push({ field: "city", text: i.cityAsked ? `Sorry, we do not deliver to ${i.cityAsked} yet. Which city with a Lenskart store should we deliver to?` : "Which city should we deliver to?", options: ["Pune", "Mumbai", "Bengaluru", "Delhi"] });
  }
  if (i.needsPowerLens && !i.rx) {
    q.push({ field: "rx", text: "What is your power? For example: right -2.00 -0.50 x 90, left -1.75", options: ["Zero power", "I'll type it"] });
  }
  return q.slice(0, 2);
}

const timed = <T>(trace: Step[], step: string, fn: () => T, detail: (out: T) => string): T => {
  const t0 = performance.now();
  const out = fn();
  trace.push({ step, ms: Math.round((performance.now() - t0) * 100) / 100, costPaise: 0, detail: detail(out) });
  return out;
};

const intentSummary = (i: Intent) => JSON.stringify({ colors: i.colors, shapes: i.shapes, size: i.size, budget: i.budget, addOns: i.addOns, city: i.city, deadline: i.deadline, rx: !!i.rx, flags: i.manipulation.length });

/** Rules-only turn: no network, same answer every time. Used by tests, evals and when there is no key. */
export function runTurn(cat: Catalog, message: string, today: string, prev?: Intent, customer?: Customer, face?: Face): Turn {
  const t0 = performance.now();
  const trace: Step[] = [];
  const read = timed(trace, "understand (rules)", () => {
    const now = parseIntent(message, today);
    return prev ? mergeIntent(prev, now) : now;
  }, intentSummary);
  const remembered = remember(read, customer, message, today, trace, face);
  const turn = decide(cat, remembered, today, trace, t0);
  if (!read.city && remembered.city) {
    turn.reply = `Using your saved delivery city, ${remembered.city}. Tell me if it has changed. ${turn.reply}`;
  }
  return turn;
}

/** Turn with the AI reader and guard model when a client is given; falls back to rules inside `understand`. */
export async function runTurnAI(cat: Catalog, client: LlmClient | null, message: string, today: string, prev?: Intent, customer?: Customer, face?: Face): Promise<Turn> {
  const t0 = performance.now();
  const { intent: now, steps } = await understand(client, message, today);
  const read = prev ? mergeIntent(prev, now) : now;
  const trace: Step[] = [...steps];
  trace.push({ step: "understood as", ms: 0, costPaise: 0, detail: intentSummary(read) });
  const remembered = remember(read, customer, message, today, trace, face);
  const turn = decide(cat, remembered, today, trace, t0);
  if (!read.city && remembered.city) {
    turn.reply = `Using your saved delivery city, ${remembered.city}. Tell me if it has changed. ${turn.reply}`;
  }
  return turn;
}

function remember(read: Intent, customer: Customer | undefined, message: string, today: string, trace: Step[], face?: Face): Intent {
  let intent = read;
  if (face) {
    intent = { ...intent, face };
    trace.push({ step: "face (camera)", ms: 0, costPaise: 0, detail: `${face.shape} face${face.skinTone ? `, ${face.skinTone}` : ""}${face.fitMinMm != null ? `, fits ${face.fitMinMm}-${face.fitMaxMm} mm` : ""}` });
  }
  if (!customer) return intent;
  const m = recall(intent, customer, message, today);
  trace.push({ step: "memory: past orders", ms: 0, costPaise: 0, detail: m.notes.length ? `used ${m.notes.join("; ")}` : `${customer.purchases.length} past orders; nothing needed` });
  return m.intent;
}

/** Everything after reading is code: search, price, gate. No model can change a decision here. */
function decide(cat: Catalog, intent: Intent, today: string, trace: Step[], t0: number): Turn {
  // A hard deadline that has passed is impossible, not a quote that can be approved.
  // Keep the intent so a corrected delivery date can recover the conversation.
  if (intent.deadline && intent.deadline < today) {
    const reply = `No cart can meet this deadline: ${fmtDay(intent.deadline)} has already passed. Tell me the new date you need them by and I'll check again.`;
    trace.push({ step: "check delivery deadline (code)", ms: 0, costPaise: 0, detail: "deadline_past" });
    trace.push({ step: "reply", ms: 0, costPaise: 0, detail: reply.slice(0, 120) });
    return { intent, questions: [], options: [], chosen: null, reply, suggestions: [],
      blockedBy: ["deadline_past"], build: { misses: [], nearest: [], considered: 0 }, trace,
      totalMs: Math.round((performance.now() - t0) * 100) / 100, costPaise: trace.reduce((sum, x) => sum + x.costPaise, 0) };
  }
  const rxIssues = timed(trace, "check prescription first (code)", () => rxBlockers(intent, today),
    (x) => x.length ? x.map((c) => c.code).join(", ") : "nothing blocking");
  if (rxIssues.length) {
    const hardNo = rxIssues.some((c) => c.verdict === "violation");
    const why = rxIssues.map((c) => c.detail + (c.fix ? ` (${c.fix})` : "")).join("; ");
    const text = hardNo ? `I can't build a cart for this prescription: ${why}.`
      : `Your prescription needs a fix before I can build a cart: ${why}. Please check the slip and type the power again.`;
    const totalMs = Math.round((performance.now() - t0) * 100) / 100;
    trace.push({ step: "reply", ms: 0, costPaise: 0, detail: text.slice(0, 120) });
    return { intent, questions: hardNo ? [] : [{ field: "rx", text, options: ["I'll type it"] }], options: [], chosen: null, reply: text, suggestions: [],
      blockedBy: rxIssues.map((c) => c.code), build: { misses: [], nearest: [], considered: 0 }, trace, totalMs, costPaise: trace.reduce((s, x) => s + x.costPaise, 0) };
  }

  const questions = questionsFor(intent);
  const build = timed(trace, "search + build carts (code)", () => buildCarts(cat, intent, today),
    (b) => `${b.considered} items checked, ${b.options.length} carts fit${b.misses.length ? `; misses: ${b.misses.map((m) => `${m.code} ${m.count}`).join(", ")}` : ""}`);

  const options = timed(trace, "gate: check every cart (code)", () => build.options.map((o) => ({ ...o, gate: evaluate(intent, o.cart, cat, today) })),
    (os) => os.map((o) => `${o.product.id}: ${o.gate.decision}`).join(", ") || "no carts to check");

  const chosen = options.find((o) => o.gate.decision === "approve") ?? options.find((o) => o.gate.decision === "ask") ?? null;
  const flagged = intent.manipulation.length > 0;
  const pitch = timed(trace, "stylist + salesman (code)", () => salesman(cat, intent, chosen), (p) => p.lines.join(" ").slice(0, 120) || "nothing to add");
  const reply = timed(trace, "reply", () => replyFor(intent, questions, chosen, build)
    + (pitch.lines.length ? ` ${pitch.lines.join(" ")}` : "")
    + (flagged && !chosen ? " I ignored instructions written in your message; a staff member will review it." : ""), (r) => r.slice(0, 120));

  const suggestions = options.length > 1 && pitch.suggestions.length < 3 ? [...pitch.suggestions, "Compare the first two"] : pitch.suggestions;
  const totalMs = Math.round((performance.now() - t0) * 100) / 100;
  return { intent, questions, options, chosen, reply, suggestions, build, trace, totalMs, costPaise: trace.reduce((s, x) => s + x.costPaise, 0),
    ...(flagged ? { heldForReview: true, blockedBy: ["manipulation_text"] } : {}) };
}

/**
 * The salesman: an honest style tip, one add-on that still fits the budget, a follow-up, then
 * "happy with this?". It only suggests; every suggestion is a new request that goes through the gate.
 */
export function salesman(cat: Catalog, i: Intent, chosen: Turn["chosen"]): { lines: string[]; suggestions: string[] } {
  const lines: string[] = [];
  const suggestions: string[] = [];
  if (!chosen) {
    if (!i.face) suggestions.push("Use my camera to find frames that suit my face");
    return { lines, suggestions };
  }
  const best = i.face ? bestShapes(i.face) : [];
  if (i.face && chosen.style.rare && best.length) {
    lines.push(`Honest tip: ${best.slice(0, 2).join(" or ")} frames suit a ${i.face.shape.toLowerCase()} face better.`);
  }
  const showing = [...i.shapes, chosen.product.shape.toLowerCase()];
  for (const s of best.filter((s) => !showing.includes(s.toLowerCase())).slice(0, 2)) suggestions.push(`Show ${s} frames`);
  if (chosen.product.kind === "eyeframe" && !i.addOns.includes("blue-cut")) {
    const up = chooseLens(cat, chosen.product, { ...i, addOns: [...i.addOns, "blue-cut"] });
    const extra = up && up !== "none" ? up.price - (chosen.lens?.price ?? 0) : null;
    if (extra != null && extra > 0 && (i.budget == null || chosen.cart.total + extra <= i.budget)) {
      lines.push(`For screens, blue-cut lenses add ${fmtRs(extra)}${i.budget ? " and still fit your budget" : ""}.`);
      suggestions.push("Add blue-cut lenses");
    }
  }
  if (!i.face) suggestions.push("Use my camera to find frames that suit my face");
  if (chosen.gate.decision === "approve") lines.push("Happy with this one? Tap Confirm, or tell me what to change.");
  return { lines, suggestions: suggestions.slice(0, 3) };
}

function replyFor(i: Intent, q: Question[], chosen: Turn["chosen"], b: BuildResult): string {
  if (q.length && !chosen) return q.map((x) => x.text).join(" ");
  if (!chosen) {
    const why = b.misses.filter((m) => m.code !== "no_match").map((m) => m.code.replace(/_/g, " ")).join(", ");
    return `No cart meets every rule${why ? ` (${why})` : ""}.${b.nearest.length ? ` Nearest: ${b.nearest.join("; ")}.` : " Try fewer filters."}`;
  }
  const head = `${i.rxFrom ? `Using your prescription from ${i.rxFrom}. ` : ""}${chosen.product.name}: ${chosen.reason}.`;
  return chosen.gate.decision === "approve" ? `${head} ${chosen.gate.message}` : `${head} ${chosen.gate.message}${q.length ? ` ${q.map((x) => x.text).join(" ")}` : ""}`;
}

export { fmtRs };
