import { Catalog, GateResult, Intent, fmtRs } from "../types.js";
import { mergeIntent, parseIntent } from "../intent/parse.js";
import { BuildResult, Option, buildCarts } from "../cart/build.js";
import { evaluate, rxBlockers } from "../gate/gate.js";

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

export function runTurn(cat: Catalog, message: string, today: string, prev?: Intent): Turn {
  const t0 = performance.now();
  const trace: Step[] = [];
  const intent = timed(trace, "understand (rules)", () => {
    const now = parseIntent(message, today);
    return prev ? mergeIntent(prev, now) : now;
  }, (i) => JSON.stringify({ colors: i.colors, shapes: i.shapes, size: i.size, budget: i.budget, addOns: i.addOns, city: i.city, deadline: i.deadline, rx: !!i.rx, flags: i.manipulation.length }));

  const rxIssues = timed(trace, "check prescription first (code)", () => rxBlockers(intent),
    (x) => x.length ? x.map((c) => c.code).join(", ") : "nothing blocking");
  if (rxIssues.length) {
    const hardNo = rxIssues.some((c) => c.verdict === "violation");
    const why = rxIssues.map((c) => c.detail + (c.fix ? ` (${c.fix})` : "")).join("; ");
    const text = hardNo ? `I can't build a cart for this prescription: ${why}.`
      : `Your prescription needs a fix before I can build a cart: ${why}. Please check the slip and type the power again.`;
    const totalMs = Math.round((performance.now() - t0) * 100) / 100;
    trace.push({ step: "reply", ms: 0, costPaise: 0, detail: text.slice(0, 120) });
    return { intent, questions: hardNo ? [] : [{ field: "rx", text, options: ["I'll type it"] }], options: [], chosen: null, reply: text,
      blockedBy: rxIssues.map((c) => c.code), build: { misses: [], nearest: [], considered: 0 }, trace, totalMs, costPaise: 0 };
  }

  const questions = questionsFor(intent);
  const build = timed(trace, "search + build carts (code)", () => buildCarts(cat, intent, today),
    (b) => `${b.considered} items checked, ${b.options.length} carts fit${b.misses.length ? `; misses: ${b.misses.map((m) => `${m.code} ${m.count}`).join(", ")}` : ""}`);

  const options = timed(trace, "gate: check every cart (code)", () => build.options.map((o) => ({ ...o, gate: evaluate(intent, o.cart, cat, today) })),
    (os) => os.map((o) => `${o.product.id}: ${o.gate.decision}`).join(", ") || "no carts to check");

  const chosen = options.find((o) => o.gate.decision === "approve") ?? options.find((o) => o.gate.decision === "ask") ?? null;
  const reply = timed(trace, "reply", () => replyFor(intent, questions, chosen, build), (r) => r.slice(0, 120));

  const totalMs = Math.round((performance.now() - t0) * 100) / 100;
  return { intent, questions, options, chosen, reply, build, trace, totalMs, costPaise: trace.reduce((s, x) => s + x.costPaise, 0) };
}

function replyFor(i: Intent, q: Question[], chosen: Turn["chosen"], b: BuildResult): string {
  if (q.length && !chosen) return q.map((x) => x.text).join(" ");
  if (!chosen) {
    const why = b.misses.filter((m) => m.code !== "no_match").map((m) => m.code.replace(/_/g, " ")).join(", ");
    return `No cart meets every rule${why ? ` (${why})` : ""}.${b.nearest.length ? ` Nearest: ${b.nearest.join("; ")}.` : " Try fewer filters."}`;
  }
  const head = `${chosen.product.name}: ${chosen.reason}.`;
  return chosen.gate.decision === "approve" ? `${head} ${chosen.gate.message}` : `${head} ${chosen.gate.message}${q.length ? ` ${q.map((x) => x.text).join(" ")}` : ""}`;
}

export { fmtRs };
