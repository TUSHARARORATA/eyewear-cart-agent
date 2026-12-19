import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { runEval } from "./run.js";

/**
 * Save headline results to docs/data/results.json (summaries only: no catalog rows, no replies).
 * Run after `npm run load` against a running server so the load numbers are fresh.
 */
const today = process.argv[2] ?? "2026-12-19";
const practice = await runEval("evals/practice.json", today);
const blind = await runEval("evals/holdout-blind.json", today);
const load = existsSync("runs/load-latest.json") ? JSON.parse(readFileSync("runs/load-latest.json", "utf8")) : null;
const firstBlindRun = existsSync("docs/data/blind-first-run.json") ? JSON.parse(readFileSync("docs/data/blind-first-run.json", "utf8")) : null;

const strip = ({ file, ...s }: { file: string } & Record<string, unknown>) => s;
const out = {
  savedAt: new Date().toISOString(),
  practice: strip(practice.summary),
  blind: strip(blind.summary),
  blindFirstRun: firstBlindRun,
  blindStillFailing: blind.rows.filter((r) => !r.pass).map((r) => ({ id: r.id, expect: r.expect, got: r.got })),
  load,
};
mkdirSync("docs/data", { recursive: true });
writeFileSync("docs/data/results.json", JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
