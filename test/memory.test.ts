import { describe, expect, it } from "vitest";
import { customersFrom } from "../src/data/customers.js";
import { runTurn } from "../src/agent/agent.js";
import { testCatalog, TODAY } from "./fixture.js";

const row = (date: string, sph: string, size = "Wide") => ({
  customer_id: "C1", customer_name: "Test Shopper", purchase_date: date, product_id: "P1", frame_shape: "Rectangle",
  frame_color: "Black", frame_size: size, sph_right: sph, cyl_right: "-0.50", axis_right: "90", sph_left: "-1.75", cyl_left: "0.00", axis_left: "", pd_mm: "62",
});

describe("memory from past orders", () => {
  it("reuses the latest prescription when the shopper says 'same as last time'", () => {
    const c = customersFrom([row("2026-03-01", "-1.00"), row("2026-09-10", "-2.00")]).get("C1")!;
    const t = runTurn(testCatalog(), "black rectangle frames, same power as last time, Pune, under 3000", TODAY, undefined, c);
    expect(t.intent.rx?.sphRight).toBe(-2);
    expect(t.intent.rxFrom).toBe("2026-09-10");
    expect(t.trace.some((s) => s.step.startsWith("memory") && s.detail.includes("2026-09-10"))).toBe(true);
    expect(t.chosen?.gate.decision).toBe("approve");
  });

  it("a typed prescription always beats memory", () => {
    const c = customersFrom([row("2026-09-10", "-2.00")]).get("C1")!;
    const t = runTurn(testCatalog(), "black rectangle frames, right -1.25, left -1.25, same as last time, Pune, under 3000", TODAY, undefined, c);
    expect(t.intent.rx?.sphRight).toBe(-1.25);
    expect(t.intent.rxFrom).toBeUndefined();
  });

  it("an old saved prescription goes to an optician, not straight to an order", () => {
    const c = customersFrom([row("2025-06-01", "-2.00")]).get("C1")!;
    const t = runTurn(testCatalog(), "black rectangle frames, same power as last time, Pune, under 3000", TODAY, undefined, c);
    expect(t.chosen?.gate.decision).toBe("ask");
    expect(t.chosen?.gate.codes).toContain("rx_old");
  });

  it("fills the usual size only when none was asked for", () => {
    const c = customersFrom([row("2026-09-10", "-2.00", "Medium"), row("2026-10-10", "-2.00", "Medium")]).get("C1")!;
    expect(runTurn(testCatalog(), "blue round frames to Pune", TODAY, undefined, c).intent.size).toBe("Medium");
    expect(runTurn(testCatalog(), "blue round frames for a wide face to Pune", TODAY, undefined, c).intent.size).toBe("Wide");
  });
});

it("remembers delivery city without overriding explicit destinations", () => {
  const c = customersFrom([row("2026-09-10", "-2.00")]).get("C1")!;
  c.city = "Bangalore";
  const cat = testCatalog();

  const remembered = runTurn(cat, "black frames under 3000", TODAY, undefined, c);
  const explicitAlias = runTurn(cat, "black frames to Bangalore", TODAY, undefined, c);
  expect(remembered.intent.city).toBeTruthy();
  expect(remembered.intent.city).toBe(explicitAlias.intent.city);
  expect(remembered.trace.some(s => s.step.startsWith("memory") && s.detail.includes(remembered.intent.city!))).toBe(true);
  expect(remembered.reply).toContain("saved delivery city");

  const explicit = runTurn(cat, "black frames to Mumbai", TODAY, undefined, c);
  expect(explicit.intent.city).toBe("Mumbai");

  const unknown = runTurn(cat, "black frames deliver to Leh", TODAY, undefined, c);
  expect(unknown.intent.city).toBeNull();
  expect(unknown.intent.cityAsked).toBe("Leh");

  c.city = "Pune";
  expect(runTurn(cat, "black frames under 3000", TODAY, undefined, c).intent.city).toBe("Pune");
});

it("preserves an old prescription's age across follow-ups until power is explicitly updated", () => {
  const c = customersFrom([row("2025-06-01", "-2.00")]).get("C1")!;
  const cat = testCatalog();
  const start = runTurn(cat, "black rectangle frames, same power as last time, Pune, under 3000", TODAY, undefined, c);
  expect(start.chosen?.gate.codes).toContain("rx_old");
  const follow = runTurn(cat, "under 2500 instead", TODAY, start.intent, c);
  expect(follow.intent.rxFrom).toBe("2025-06-01");
  expect(follow.chosen?.gate.decision).toBe("ask");
  expect(follow.chosen?.gate.codes).toContain("rx_old");
  const update = runTurn(cat, "new power right -1.25, left -1.25", TODAY, follow.intent, c);
  expect(update.intent.rxFrom).toBeUndefined();
  expect(update.chosen?.gate.codes).not.toContain("rx_old");
});
