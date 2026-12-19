import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { runEval } from "./run.js";

/**
 * Save headline results to docs/data/results.json (summaries only: no catalog rows, no replies).
 * Run after `npm run load` against a running server so the load numbers are fresh.
 */
const today = process.argv[2] ?? "2026-12-19";
const practice = await runEval("evals/practice.json", today);
const blind = await runEval("evals/holdout-blind.json", today);
const conversations = await runEval("evals/conversations.json", today);
const conversationsBlind = await runEval("evals/conversations-blind.json", today);
const load = existsSync("runs/load-latest.json") ? JSON.parse(readFileSync("runs/load-latest.json", "utf8")) : null;
const firstBlindRun = existsSync("docs/data/blind-first-run.json") ? JSON.parse(readFileSync("docs/data/blind-first-run.json", "utf8")) : null;

const strip = ({ file, ...s }: { file: string } & Record<string, unknown>) => s;

/** Latest saved run with the AI reader on, per eval file (runs cost money, so they are not re-run here). */
function latestAi(file: string) {
  const runs = existsSync("runs") ? readdirSync("runs").filter((f) => /^eval-.*\.json$/.test(f)).sort().reverse() : [];
  for (const f of runs) {
    const r = JSON.parse(readFileSync(`runs/${f}`, "utf8"));
    if (r.summary?.file?.endsWith(file) && /AI/.test(r.summary.mode)) return strip(r.summary);
  }
  return null;
}
const out = {
  savedAt: new Date().toISOString(),
  practice: strip(practice.summary),
  blind: strip(blind.summary),
  practiceWithAi: latestAi("practice.json"),
  blindWithAi: latestAi("holdout-blind.json"),
  conversations: strip(conversations.summary),
  conversationsWithAi: latestAi("conversations.json"),
  conversationsBlind: strip(conversationsBlind.summary),
  conversationsBlindFirstRun: { passed: 14, cases: 15, wrongCarts: 0, note: "first run against commit 2161fa2, rules only; scored by a separate reviewer agent" },
  conversationsBlindStillFailing: conversationsBlind.rows.filter((r) => !r.pass).map((r) => ({ id: r.id, expect: r.expect, got: r.got })),
  blindFirstRun: firstBlindRun,
  blindStillFailing: blind.rows.filter((r) => !r.pass).map((r) => ({ id: r.id, expect: r.expect, got: r.got })),
  load,
};
mkdirSync("docs/data", { recursive: true });
writeFileSync("docs/data/results.json", JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
