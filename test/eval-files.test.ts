import { it, expect } from "vitest";
import { evalFile } from "../src/eval/files.js";

it("exposes only allowlisted eval files, including blind suites", () => {
  expect(evalFile("holdout-blind")).toBe("evals/holdout-blind.json");
  expect(evalFile("conversations-blind")).toBe("evals/conversations-blind.json");
  expect(evalFile("captured")).toBe("evals/captured.json");
  expect(evalFile("conversations")).toBe("evals/conversations.json");
  expect(evalFile("../../.env")).toBe("evals/practice.json");
});
