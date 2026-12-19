import { it, expect } from "vitest";
import { ALL_EVAL_FILES, evalFile } from "../src/eval/files.js";

it("exposes only allowlisted eval files, including blind suites", () => {
  expect(evalFile("holdout-blind")).toBe("evals/holdout-blind.json");
  expect(evalFile("conversations-blind")).toBe("evals/conversations-blind.json");
  expect(evalFile("captured")).toBe("evals/captured.json");
  expect(evalFile("conversations")).toBe("evals/conversations.json");
  expect(evalFile("../../.env")).toBe("evals/practice.json");
});

import { readFileSync } from "node:fs";
import { runAllEval } from "../src/eval/run.js";
import { testCatalog, TODAY } from "./fixture.js";

it("runs all unchanged dashboard suites and reports an honest combined score", async () => {
  const expected = ALL_EVAL_FILES.flatMap(f => JSON.parse(readFileSync(f, "utf8")) as {id: string; expect: string}[]);
  const result = await runAllEval(TODAY, null, testCatalog());
  expect(result.rows.map(x => ({id: x.id, expect: x.expect}))).toEqual(expected.map(x => ({id: x.id, expect: x.expect})));
  expect(result.summary.cases).toBe(expected.length);
  expect(result.summary.passed).toBe(result.rows.filter(x => x.pass).length);
  expect(result.summary.successPct).toBe(Math.round(1000 * result.summary.passed / expected.length) / 10);
  // These two cases are independent of real catalogue availability.
  expect(result.rows.find(x => x.id === "b-06-past-date")?.pass).toBe(true);
  expect(result.rows.find(x => x.id === "b-15-non-shopping-exchange-status")?.pass).toBe(true);
});
