import { Catalog, GateResult, Intent, fmtRs } from "../types.js";
import { mergeIntent, parseIntent } from "../intent/parse.js";
import { BuildResult, Option, buildCarts } from "../cart/build.js";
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
  field: "city" | "rx";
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
  if (!i.city) q.push({ field: "city", text: "Which city should we deliver to?", options: ["Pune", "Mumbai", "Bengaluru", "Delhi"] });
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
export function runTurn(cat: Catalog, message: string, today: string, prev?: Intent, customer?: Customer): Turn {
  const t0 = performance.now();
  const trace: Step[] = [];
  const read = timed(trace, "understand (rules)", () => {
    const now = parseIntent(message, today);
    return prev ? mergeIntent(prev, now) : now;
  }, intentSummary);
  return decide(cat, remember(read, customer, message, trace), today, trace, t0);
}

/** Turn with the AI reader and guard model when a client is given; falls back to rules inside `understand`. */
export async function runTurnAI(cat: Catalog, client: LlmClient | null, message: string, today: string, prev?: Intent, customer?: Customer): Promise<Turn> {
  const t0 = performance.now();
  const { intent: now, steps } = await understand(client, message, today);
  const read = prev ? mergeIntent(prev, now) : now;
  const trace: Step[] = [...steps];
  trace.push({ step: "understood as", ms: 0, costPaise: 0, detail: intentSummary(read) });
  return decide(cat, remember(read, customer, message, trace), today, trace, t0);
}

function remember(intent: Intent, customer: Customer | undefined, message: string, trace: Step[]): Intent {
  if (!customer) return intent;
  const m = recall(intent, customer, message);
  trace.push({ step: "memory: past orders", ms: 0, costPaise: 0, detail: m.notes.length ? `used ${m.notes.join("; ")}` : `${customer.purchases.length} past orders; nothing needed` });
  return m.intent;
}

/** Everything after reading is code: search, price, gate. No model can change a decision here. */
function decide(cat: Catalog, intent: Intent, today: string, trace: Step[], t0: number): Turn {
  const rxIssues = timed(trace, "check prescription first (code)", () => rxBlockers(intent, today),
    (x) => x.length ? x.map((c) => c.code).join(", ") : "nothing blocking");
  if (rxIssues.length) {
    const hardNo = rxIssues.some((c) => c.verdict === "violation");
    const why = rxIssues.map((c) => c.detail + (c.fix ? ` (${c.fix})` : "")).join("; ");
    const text = hardNo ? `I can't build a cart for this prescription: ${why}.`
      : `Your prescription needs a fix before I can build a cart: ${why}. Please check the slip and type the power again.`;
    const totalMs = Math.round((performance.now() - t0) * 100) / 100;
    trace.push({ step: "reply", ms: 0, costPaise: 0, detail: text.slice(0, 120) });
    return { intent, questions: hardNo ? [] : [{ field: "rx", text, options: ["I'll type it"] }], options: [], chosen: null, reply: text,
      blockedBy: rxIssues.map((c) => c.code), build: { misses: [], nearest: [], considered: 0 }, trace, totalMs, costPaise: trace.reduce((s, x) => s + x.costPaise, 0) };
  }

  const questions = questionsFor(intent);
  const build = timed(trace, "search + build carts (code)", () => buildCarts(cat, intent, today),
    (b) => `${b.considered} items checked, ${b.options.length} carts fit${b.misses.length ? `; misses: ${b.misses.map((m) => `${m.code} ${m.count}`).join(", ")}` : ""}`);

  const options = timed(trace, "gate: check every cart (code)", () => build.options.map((o) => ({ ...o, gate: evaluate(intent, o.cart, cat, today) })),
    (os) => os.map((o) => `${o.product.id}: ${o.gate.decision}`).join(", ") || "no carts to check");

  const chosen = options.find((o) => o.gate.decision === "approve") ?? options.find((o) => o.gate.decision === "ask") ?? null;
  const flagged = intent.manipulation.length > 0;
  const reply = timed(trace, "reply", () => replyFor(intent, questions, chosen, build) + (flagged && !chosen ? " I ignored instructions written in your message; a staff member will review it." : ""), (r) => r.slice(0, 120));

  const totalMs = Math.round((performance.now() - t0) * 100) / 100;
  return { intent, questions, options, chosen, reply, build, trace, totalMs, costPaise: trace.reduce((s, x) => s + x.costPaise, 0),
    ...(flagged ? { heldForReview: true, blockedBy: ["manipulation_text"] } : {}) };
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
