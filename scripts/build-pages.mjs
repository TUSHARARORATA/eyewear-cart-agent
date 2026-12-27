// Builds the static copy for GitHub Pages into dist-pages/: the real server (src/server.ts), bundled
// for the browser, answers the page's own requests in the tab. An invented sample shop takes the
// place of the private data and there is no AI client.   npm run build:pages
import { build } from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";

const OUT = "dist-pages";
const REPO = "https://github.com/TUSHARARORATA/eyewear-cart-agent";

/** Apply every edit, or stop: a silent miss would publish the wrong text. */
function edit(name, text, edits) {
  for (const [from, to] of edits) {
    const next = text.replace(from, () => to);
    if (next === text) throw new Error(`${name}: nothing matched ${from}`);
    text = next;
  }
  return text;
}

// Modules swapped for browser versions, and the few lines that name the real shop.
const SWAP = {
  "ai/llm.ts": "no-ai.ts", "ai/understand.ts": "no-ai.ts", "style/style.ts": "style.ts",
  "data/catalog.ts": "sample-shop.ts",
};
const EDITS = {
  "server.ts": [
    [/\/\/ Product photos for the try-on[\s\S]*?(?=\/\*\* Staff drill)/, ""],
    ['import { loadCustomers } from "./data/customers.js"', 'import { loadCustomers } from "./pages/sample-shop.js"'],
    ["loadCustomers(cat.byId)", "loadCustomers()"],
    ["new Date().toISOString().slice(0, 10)", 'new Date().toLocaleDateString("en-CA")'],
  ],
  "data/customers.ts": [[/import \{ DATA_DIR[^\n]*/, 'const DATA_DIR = "", SHARED_CSV = "", readCsv = (_: string): Record<string, string>[] => [], normColor = (c: string) => c;']],
  "eval/run.ts": [[/if \(process\.argv\[1\][\s\S]*$/, ""]], // its command line
  "types.ts": [["`Lenskart ${n} store`", "`${n} store`"]],
  "intent/parse.ts": [[/export const BRANDS[\s\S]*?\n\};/, 'export const BRANDS: Record<string, string[]> = { juniper: ["juniper"], monsoon: ["monsoon"], quill: ["quill"] };']],
  "gate/gate.ts": [["pick a city with a Lenskart store", "pick a city with a sample store"], ["a fitting in a Lenskart store", "a fitting in a store"]],
  "agent/agent.ts": [["Which city with a Lenskart store", "Which city with a sample store"]],
  "agent/refine.ts": [
    ["handled by Lenskart customer care or any Lenskart store", "handled by a shop's customer care, not here"],
    ["frames from Lenskart's catalogue", "frames from an invented sample catalogue"],
    ["A model only reads your message; it cannot change prices or approve anything.", "In this copy, rules in code read your message; there is no AI model."],
    ["it is the best match for what you asked, and ${o.product.sold} people bought it", "it is the best match for what you asked"],
  ],
  "agent/session.ts": [
    ["from the Lenskart range", "from the sample range"], ["Prices are fixed by Lenskart", "Prices here are fixed"],
    ["|titan eye", "|vincent chase|john jacobs|owndays|fossil|titan eye"],
  ],
  "agent/monitor.ts": [['"AI reader on"', '"rules only (this copy has no AI reader)"'], ["reset by staff: AI reader back on", "reset by staff"]],
};

const swap = {
  name: "static-copy",
  setup(b) {
    const pages = resolve("src/pages");
    b.onResolve({ filter: /^(node:|@hono\/node-server$)/ }, () => ({ path: `${pages}/shims.ts` }));
    b.onResolve({ filter: /^\.\.?\// }, (a) => {
      const file = resolve(a.resolveDir, a.path).replace(/\.js$/, ".ts");
      const to = SWAP[file.split("/src/")[1]];
      return to ? { path: `${pages}/${to}` } : undefined;
    });
    b.onLoad({ filter: /\/src\/.*\.ts$/ }, (a) => {
      const rel = a.path.split("/src/")[1];
      const edits = EDITS[rel];
      return edits ? { contents: edit(rel, readFileSync(a.path, "utf8"), edits), loader: "ts" } : undefined;
    });
  },
};

// Request sets written for this project. Their notes compare against the private data, so they are left out.
const evals = Object.fromEntries(["practice", "holdout-blind", "conversations", "conversations-blind"].map((n) => [`evals/${n}.json`,
  JSON.parse(readFileSync(`evals/${n}.json`, "utf8").replace("from lenskart", "from you")).map(({ id, message, turns, expect, why, must }) => ({ id, message, turns, expect, why, must }))]));

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT);
await build({
  entryPoints: ["src/server.ts"], outfile: `${OUT}/server.js`, bundle: true, format: "iife", platform: "browser", target: "es2022",
  minify: true, legalComments: "none", drop: ["console"], inject: ["src/pages/shims.ts"], plugins: [swap],
  banner: { js: `var process={env:{},argv:[]},__EVALS__=${JSON.stringify(evals)};` },
});

const face = edit("face.js", readFileSync("public/face.js", "utf8"), [
  [/import \{ FaceLandmarker[^\n]*\n/, ""],
  // Load the face reader only when it is used, so the page needs no other site to start.
  ["const files = await FilesetResolver", 'const { FaceLandmarker, FilesetResolver } = await import("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs");\n  const files = await FilesetResolver'],
  ["`/api/img?u=${encodeURIComponent(imageUrl)}`", "imageUrl"],
]);
await build({ stdin: { contents: face, loader: "js" }, outfile: `${OUT}/face.js`, format: "esm", target: "es2022", minify: true, legalComments: "none" });

const NOTICE = `<aside class="copy" aria-label="About this copy"><strong>Static copy.</strong> Runs entirely in this tab, with an invented sample shop: made-up frames, prices, stores and shoppers, and nothing is really ordered. The full app runs on a server and can add an AI reader; here only the rules read your message. A hackathon project, not a Lenskart product. <a href="${REPO}">Code and full version on GitHub</a></aside>`;
writeFileSync(`${OUT}/index.html`, edit("index.html", readFileSync("public/index.html", "utf8"), [
  ["<title>", '<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 32 32%27%3E%3Crect width=%2732%27 height=%2732%27 rx=%277%27 fill=%27%230f1b3d%27/%3E%3Cg fill=%27none%27 stroke=%27%23fff%27 stroke-width=%272.5%27%3E%3Ccircle cx=%2710%27 cy=%2717%27 r=%275%27/%3E%3Ccircle cx=%2722%27 cy=%2717%27 r=%275%27/%3E%3Cpath d=%27M15 16q1-1 2 0%27/%3E%3C/g%3E%3C/svg%3E">\n<title>'],
  ["</style>", "  .copy { background:#fff7e6; border-bottom:1px solid #e8c77a; padding:8px 20px; font-size:14px; }\n  .copy a { color:var(--brand); }\n  .card { min-width:0; overflow-x:auto; }\n  #trace td:last-child, #checks td:last-child, #stress p, #config { overflow-wrap:anywhere; }\n  #who { max-width:100%; }\n  form.ask { background:none; }\n  button:disabled { opacity:.5; cursor:not-allowed; }\n  @media (max-width: 480px) { form.ask { flex-wrap:wrap; } form.ask input { flex:1 1 100%; } nav { margin-left:0; } }\n</style>"],
  ["</header>", `</header>\n${NOTICE}`],
  ["The AI reads; the rules decide.", "The rules decide."],
  ["only the shape, tone and width are sent.", "nothing is sent anywhere. The camera button downloads the face reader first."],
  ["<h3>Staff sign-in</h3>", "<h3>Staff sign-in</h3>\n    <p>This copy's PIN is <strong>2468</strong>. In the full app the PIN stays on the server.</p>"],
  [/Watches every live AI turn\.[^<]*/, "In the full app this watches every live AI turn and switches the AI reader off when replies get slow, the model keeps failing or spend drifts. This copy has no AI turns to watch; the drill feeds it ten made-up failures so you can see it react."],
  ['<label><input type="checkbox" id="useai"> use AI reader</label> ', ""],
  ['useAi: $("#useai").checked', "useAi: false"],
  ["<h2>Test results</h2>", '<h2>Test results</h2>\n      <p class="muted">The project\'s own request sets, run now in this tab against the sample shop. The results in the README were measured on the full catalogue.</p>'],
  ["Run scripts/returns_impact.py to measure this.", "Measured in the full project on private order data, so the figures are not part of this copy."],
  [/  const pct = \(x\) =>[\s\S]*?later orders only\.`;\n/, ""],
  ["mm from Lenskart's face scan", "mm wide"],
  ['s.p95ms + " ms"', 's.p95ms.toFixed(1) + " ms"'],
  ["return fetch(path, body", "return window.cartServer(path, body"],
  ["<script>\nconst $", '<script src="./server.js"></script>\n<script>\nconst $'],
  ['src="/face.js"', 'src="./face.js"'],
]));
writeFileSync(`${OUT}/.nojekyll`, "");
cpSync("LICENSE", `${OUT}/LICENSE`);

// Last gate: only the notice may name Lenskart, and nothing may point at its hosts or data files.
for (const f of ["index.html", "server.js", "face.js"]) {
  const text = readFileSync(`${OUT}/${f}`, "utf8").replace(NOTICE, "");
  const bad = text.match(/.{0,40}(lenskart|track ?0?[23]|odin_synthetic|\.csv).{0,40}/i);
  if (bad) throw new Error(`${f} still mentions private-data terms: ${bad[0]}`);
}
console.log(`Built ${OUT}/ (${["index.html", "server.js", "face.js"].map((f) => `${basename(f)} ${Math.round(readFileSync(`${OUT}/${f}`).length / 1024)} KB`).join(", ")})`);
