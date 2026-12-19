// Time every practice request on the real catalogue, in one process (no HTTP). Prints the slowest.
import { readFileSync } from "node:fs";
import { loadCatalog } from "../src/data/catalog.js";
import { runTurn } from "../src/agent/agent.js";

const cat = loadCatalog();
const msgs: string[] = JSON.parse(readFileSync("evals/practice.json", "utf8")).map((c: { message: string }) => c.message);
const times: [number, string][] = [];
for (let round = 0; round < 3; round++) {
  for (const m of msgs) {
    const t0 = performance.now();
    runTurn(cat, m, "2026-12-19");
    if (round === 2) times.push([performance.now() - t0, m]);
  }
}
times.sort((a, b) => b[0] - a[0]);
const total = times.reduce((s, [t]) => s + t, 0);
console.log(`mean ${(total / times.length).toFixed(1)} ms per request, ${(1000 / (total / times.length)).toFixed(0)} per second on one core`);
for (const [t, m] of times.slice(0, 5)) console.log(`${t.toFixed(1).padStart(7)} ms  ${m.slice(0, 70)}`);
