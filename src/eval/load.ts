import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

/** Fire requests at a running server with N at a time; report p50/p95/p99 and errors. */
const base = process.env.BASE ?? "http://localhost:8787";
const total = Number(process.argv[2] ?? 500);
const concurrency = Number(process.argv[3] ?? 25);
const messages: string[] = JSON.parse(readFileSync("evals/practice.json", "utf8")).map((c: { message: string }) => c.message);

const times: number[] = [];
let errors = 0;
let next = 0;

async function worker() {
  while (next < total) {
    const i = next++;
    const t0 = performance.now();
    try {
      const r = await fetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: messages[i % messages.length] }) });
      if (!r.ok) errors++;
      await r.json();
    } catch { errors++; }
    times.push(performance.now() - t0);
  }
}

const t0 = performance.now();
await Promise.all(Array.from({ length: concurrency }, worker));
const wall = (performance.now() - t0) / 1000;
times.sort((a, b) => a - b);
const p = (q: number) => Math.round(times[Math.min(times.length - 1, Math.floor(q * times.length))] * 10) / 10;
const out = { requests: total, concurrency, errors, p50ms: p(0.5), p95ms: p(0.95), p99ms: p(0.99), perSecond: Math.round(total / wall) };
console.log(JSON.stringify(out, null, 2));
mkdirSync("runs", { recursive: true });
writeFileSync("runs/load-latest.json", JSON.stringify(out, null, 2));
