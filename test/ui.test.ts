import { it, expect } from "vitest";
import { readFileSync } from "node:fs";

it("uses accessible in-page forms for staff sign-in and failure capture", () => {
  const html = readFileSync("public/index.html", "utf8");
  expect(html).not.toMatch(/\bprompt\s*\(/);
  expect(html).toContain('<dialog id="pinDialog">');
  expect(html).toContain('<dialog id="captureDialog">');
  expect(html).toContain('type="password"');
  expect(html).not.toContain('sessionStorage.setItem("staffPin"');
  expect(html).toContain('runEval("all")');
  expect(html).toContain('runEval("holdout-blind")');
  expect(html).toContain('runEval("conversations-blind")');
});
