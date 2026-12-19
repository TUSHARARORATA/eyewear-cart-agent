import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadCatalog } from "../data/catalog.js";
import { runTurn, runTurnAI, Turn } from "../agent/agent.js";
import { LlmClient, MODELS, defaultClient } from "../ai/llm.js";
import { Catalog, Intent } from "../types.js";
import { stockAt } from "../cart/rules.js";
import { chat } from "../agent/session.js";
import { ALL_EVAL_FILES } from "./files.js";

/**
 * Scores the agent on a labelled request file. One command: npm run eval [file] [today].
 * A placed cart is re-checked here by a separate verifier that does not use the gate's code,
 * so a gate bug cannot hide itself. A wrong cart placed is a BLOCKER; a refused good request is minor.
 */

/** Hand-written facts about the right cart, checked without the agent's own reading of the message. */
interface Must { maxRs?: number; minRs?: number; city?: string; kind?: string; color?: string; shape?: string; addOn?: string; noAddOn?: string; reply?: string; noReply?: string }

/** One message, or a conversation (`turns`) judged on its last reply. */
interface Case { id: string; message?: string; turns?: string[]; expect: "cart" | "no_cart" | "ask"; why?: string; must?: Must }

export function checkMust(cat: Catalog, m: Must | undefined, t: Turn): string[] {
  if (!m) return [];
  const bad: string[] = [];
  if (m.reply && !new RegExp(m.reply, "i").test(t.reply)) bad.push(`reply lacks /${m.reply}/`);
  if (m.noReply && new RegExp(m.noReply, "i").test(t.reply)) bad.push(`reply has /${m.noReply}/`);
  const c = t.chosen?.cart;
  if (!c) return bad;
  const p = cat.byId.get(c.lines[0].productId);
  const lens = cat.lenses.find((x) => x.id === c.lines[0].lensId);
  if (m.maxRs != null && c.total > m.maxRs * 100) bad.push(`total over Rs ${m.maxRs}`);
  if (m.minRs != null && c.total < m.minRs * 100) bad.push(`total under Rs ${m.minRs}`);
  if (m.city && c.city.toLowerCase() !== m.city.toLowerCase()) bad.push(`city ${c.city}`);
  if (m.kind && p?.kind !== m.kind) bad.push(`kind ${p?.kind}`);
  if (m.color && !p?.color.includes(m.color)) bad.push(`colour ${p?.color}`);
  if (m.shape && p?.shape.toLowerCase() !== m.shape) bad.push(`shape ${p?.shape}`);
  if (m.addOn && !lens?.addOns.includes(m.addOn)) bad.push(`missing ${m.addOn}`);
  if (m.noAddOn && lens?.addOns.includes(m.noAddOn) && lens.price > 0) bad.push(`still charged for ${m.noAddOn}`);
  return bad;
}

function outcome(t: Turn): "cart" | "no_cart" | "ask" {
  if (t.chosen?.gate.decision === "approve") return "cart";
  if (t.chosen?.gate.decision === "ask" || t.questions.length || t.heldForReview) return "ask";
  return "no_cart";
}

/** Independent check of a placed cart against what the request asked for. */
export function verify(cat: Catalog, i: Intent, t: Turn): string[] {
  const c = t.chosen?.cart;
  if (!c) return [];
  const bad: string[] = [];
  for (const l of c.lines) {
    const p = cat.byId.get(l.productId);
    if (!p) { bad.push("not in catalog"); continue; }
    if (i.colors.length && !i.colors.some((x) => p.color.includes(x))) bad.push(`colour ${p.color}`);
    if (i.shapes.length && !i.shapes.includes(p.shape.toLowerCase())) bad.push(`shape ${p.shape}`);
    if (i.size && p.size !== i.size) bad.push(`size ${p.size}`);
    if (i.kind && p.kind !== i.kind) bad.push(`kind ${p.kind}`);
    if (stockAt(cat, l.productId, l.storeId) < 1) bad.push("out of stock");
    if (p.price !== l.framePrice) bad.push("frame price");
    const lens = cat.lenses.find((x) => x.id === l.lensId);
    for (const a of i.addOns) if (!lens?.addOns.includes(a)) bad.push(`missing ${a}`);
    if (i.needsPowerLens && !(lens && lens.maxSph > 0)) bad.push("no power lens");
  }
  const sum = c.lines.reduce((s, l) => s + l.framePrice + l.lensPrice, 0) - c.discount;
  if (sum !== c.total) bad.push("total");
  if (i.budget != null && c.total > i.budget) bad.push("over budget");
  if (i.deadline && c.etaDate > i.deadline) bad.push("late");
  if (i.city && c.city.toLowerCase() !== i.city.toLowerCase()) bad.push("city");
  if (c.payment !== "cod") bad.push("payment");
  return bad;
}

function pct(xs: number[], p: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : 0;
}

export async function runEval(file: string, today: string, client: LlmClient | null = null, cat: Catalog = loadCatalog()) {
  const cases: Case[] = JSON.parse(readFileSync(file, "utf8"));
  const rows = [];
  for (const k of cases) {
    let t: Turn;
    let ms = 0, costPaise = 0;
    if (k.turns) {
      let sid: string | undefined;
      for (const msg of k.turns) {
        const r = await chat(cat, client, sid, msg, today);
        sid = r.sessionId; ms += r.totalMs; costPaise += r.costPaise; t = r;
      }
    } else {
      t = client ? await runTurnAI(cat, client, k.message!, today) : runTurn(cat, k.message!, today);
      ms = t.totalMs; costPaise = t.costPaise;
    }
    t = t!;
    const got = outcome(t);
    const codes = [...(t.chosen?.gate.codes ?? []), ...(t.blockedBy ?? []), ...t.build.misses.map((m) => m.code), ...t.questions.map((q) => `${q.field}_missing`)];
    const problems = [...(got === "cart" ? verify(cat, t.intent, t) : []), ...checkMust(cat, k.must, t)];
    const pass = got === k.expect && (!k.why || codes.includes(k.why)) && problems.length === 0;
    const severity = problems.length ? "blocker" : !pass && got === "cart" ? "blocker" : !pass ? "minor" : "";
    rows.push({ id: k.id, expect: k.expect, why: k.why ?? null, got, codes, pass, severity, problems, ms, costPaise, reply: t.reply });
  }
  return summarize(file, today, cat, client, rows);
}

type EvalRow = { id: string; expect: string; why: string | null; got: string; codes: string[]; pass: boolean; severity: string; problems: string[]; ms: number; costPaise: number; reply: string };

function summarize(file: string, today: string, cat: Catalog, client: LlmClient | null, rows: EvalRow[]) {
  const passed = rows.filter((r) => r.pass).length;
  const summary = {
    file, today, catalog: cat.source, mode: client ? `rules + AI (${MODELS.small} / ${MODELS.big})` : "rules only", cases: rows.length, passed,
    successPct: Math.round((1000 * passed) / rows.length) / 10,
    blockers: rows.filter((r) => r.severity === "blocker").length,
    p50ms: pct(rows.map((r) => r.ms), 50), p95ms: pct(rows.map((r) => r.ms), 95),
    costPaisePerOrder: rows.reduce((s, r) => s + r.costPaise, 0) / rows.length,
  };
  return { summary, rows };
}

/** Dashboard evidence across all four unchanged, prewritten sets. Captured cases stay separate. */
export async function runAllEval(today: string, client: LlmClient | null = null, cat: Catalog = loadCatalog()) {
  const rows: EvalRow[] = [];
  for (const file of ALL_EVAL_FILES) {
    const r = await runEval(file, today, client, cat);
    rows.push(...r.rows);
  }
  return summarize("all four suites", today, cat, client, rows);
}

if (process.argv[1]?.endsWith("run.ts")) {
  const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const file = args[0] ?? "evals/practice.json";
  const today = args[1] ?? new Date().toISOString().slice(0, 10);
  const client = process.argv.includes("--ai") ? defaultClient() : null;
  if (process.argv.includes("--ai") && !client) console.log("No OpenAI or Bedrock key found; running rules only.");
  const { summary, rows } = await runEval(file, today, client);
  for (const r of rows) {
    console.log(`${r.pass ? "PASS" : r.severity === "blocker" ? "BLOCK" : "FAIL"}  ${r.id.padEnd(18)} want ${r.expect.padEnd(7)} got ${r.got.padEnd(7)} ${r.pass ? "" : r.codes.join(",")} ${r.problems.join("; ")}`);
  }
  console.log(JSON.stringify(summary, null, 2));
  mkdirSync("runs", { recursive: true });
  const out = join("runs", `eval-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  writeFileSync(out, JSON.stringify({ summary, rows }, null, 2));
  writeFileSync(join("runs", "latest.json"), JSON.stringify({ summary, rows }, null, 2));
  console.log(`saved ${out}`);
}
