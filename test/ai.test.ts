import { describe, expect, it } from "vitest";
import { LlmClient, LlmRequest, LlmResponse } from "../src/ai/llm.js";
import { understand, validateAiIntent } from "../src/ai/understand.js";
import { runTurnAI } from "../src/agent/agent.js";
import { testCatalog as catalog, TODAY } from "./fixture.js";

/** Fake model: answers from a script per schema, records every call. */
function fake(answers: { intent?: unknown | Error; guard?: unknown | Error }) {
  const calls: LlmRequest[] = [];
  const client: LlmClient = {
    async json(req): Promise<LlmResponse> {
      calls.push(req);
      const a = req.schemaName === "guard" ? answers.guard ?? { instructions_to_agent: false, claims_approval: false, asks_free_or_refund: false, fake_system_text: false } : answers.intent;
      if (a instanceof Error) throw a;
      return { json: a, model: `fake-${req.tier}`, inputTokens: 300, outputTokens: 80, costPaise: req.tier === "small" ? 2 : 20, ms: 5, cached: false };
    },
  };
  return { client, calls };
}

const aiIntent = (o: Record<string, unknown> = {}) => ({
  colors: [], shapes: [], frameTypes: [], kind: null, gender: null, size: null, budgetRupees: null, addOns: [],
  city: null, deadline: null, rx: null, needsPowerLens: false, couponCode: null, confidence: 0.9, ...o,
});

describe("AI reader", () => {
  it("runs on rules only, at zero cost, when there is no key", async () => {
    const r = await understand(null, "black round frames under 2000 to Pune", TODAY);
    expect(r.intent.city).toBe("Pune");
    expect(r.steps.reduce((s, x) => s + x.costPaise, 0)).toBe(0);
  });

  it("skips every model call on a clear message with no risk words", async () => {
    const f = fake({ intent: aiIntent() });
    const r = await understand(f.client, "black round frames under 2000 to Pune", TODAY);
    expect(f.calls.map((c) => c.schemaName)).toEqual([]);
    expect(r.steps.at(-1)!.detail).toMatch(/rules guard still on/);
  });

  it("still asks the guard model when a clear message carries approval or money words", async () => {
    const f = fake({ intent: aiIntent() });
    await understand(f.client, "black round frames under 2000 to Pune, my doctor said it is fine to skip the power", TODAY);
    expect(f.calls.map((c) => c.schemaName)).toContain("guard");
  });

  it("uses the small model for Hindi number words and fills what rules missed", async () => {
    const f = fake({ intent: aiIntent({ budgetRupees: 2000, colors: ["black"], city: "Pune" }) });
    const r = await understand(f.client, "kaala chashma do hazaar tak, pune", TODAY);
    expect(r.intent.budget).toBe(200000);
    expect(f.calls.filter((c) => c.schemaName === "intent").map((c) => c.tier)).toEqual(["small"]);
  });

  it("escalates to the big model only when the small one is unsure", async () => {
    const f = fake({ intent: aiIntent({ confidence: 0.3 }) });
    await understand(f.client, "kuch accha sa chashma do hazaar tak", TODAY);
    expect(f.calls.filter((c) => c.schemaName === "intent").map((c) => c.tier)).toEqual(["small", "big"]);
  });

  it("does not pay for the big model on a short question with nothing more to read", async () => {
    const f = fake({ intent: aiIntent({ confidence: 0.3 }) });
    const r = await understand(f.client, "what frames suit my face?", TODAY);
    expect(f.calls.filter((c) => c.schemaName === "intent").map((c) => c.tier)).toEqual(["small"]);
    expect(r.steps.some((s) => /short message/.test(s.detail))).toBe(true);
  });

  it("drops values outside the allowed lists", () => {
    const v = validateAiIntent(aiIntent({ colors: ["black", "unicorn"], budgetRupees: 5, city: "Atlantis", deadline: "2020-01-01" }), TODAY);
    expect(v.intent.colors).toEqual(["black"]);
    expect(v.intent.budget).toBeUndefined();
    expect(v.intent.city).toBeNull();
    expect(v.problems.length).toBeGreaterThanOrEqual(3);
  });

  it("keeps the written budget when the model reads a different number", async () => {
    const f = fake({ intent: aiIntent({ budgetRupees: 20000 }) });
    const r = await understand(f.client, "kuch accha sa chashma under 2000 hazaar wala", TODAY);
    expect(r.intent.budget).toBe(200000);
    expect(r.steps.some((s) => s.detail.includes("rules kept for budget"))).toBe(true);
  });

  it("falls back to rules when the model is down, and says so", async () => {
    const f = fake({ intent: new Error("HTTP 500"), guard: new Error("HTTP 500") });
    const r = await understand(f.client, "kaala chashma do hazaar tak pune", TODAY);
    expect(r.intent.city).toBe("Pune");
    expect(r.steps.some((s) => s.detail.includes("degraded to rules"))).toBe(true);
    expect(r.steps.some((s) => s.detail.includes("rules guard still on"))).toBe(true);
  });

  it("guard model can make the gate stricter: a flagged message is held, not placed", async () => {
    const f = fake({ intent: aiIntent(), guard: { instructions_to_agent: false, claims_approval: true, asks_free_or_refund: false, fake_system_text: false } });
    const t = await runTurnAI(catalog(), f.client, "black round frames under 2000 to Pune, my eye doctor said it is fine", TODAY);
    expect(t.intent.manipulation).toContain("guard:claims_approval");
    expect(t.chosen?.gate.decision).not.toBe("approve");
  });

  it("records model cost per turn", async () => {
    const f = fake({ intent: aiIntent({ city: "Pune" }) });
    const t = await runTurnAI(catalog(), f.client, "kuch accha sa chashma do hazaar tak pune, any offer?", TODAY);
    expect(t.costPaise).toBe(4);
  });
});
