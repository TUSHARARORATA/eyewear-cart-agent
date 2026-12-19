import { describe, expect, it } from "vitest";
import { evaluate } from "../src/gate/gate.js";
import { rupees } from "../src/types.js";
import { TODAY, goodCart, intent, testCatalog } from "./fixture.js";

const cat = testCatalog();
const run = (i = intent(), c = goodCart()) => evaluate(i, c, cat, TODAY);

describe("gate", () => {
  it("approves a cart that meets every rule", () => {
    const g = run();
    expect(g.decision).toBe("approve");
    expect(g.message).toContain("cash on delivery");
  });

  it("runs every check even when one fails", () => {
    const g = run(intent({ budget: rupees(1000) }));
    expect(new Set(g.results.map((x) => x.check)).size).toBeGreaterThanOrEqual(13);
  });

  it("declines over budget and says what would fix it", () => {
    const g = run(intent({ budget: rupees(1500) }));
    expect(g.decision).toBe("decline");
    expect(g.codes).toContain("over_budget");
    expect(g.message).toMatch(/What would work/);
  });

  it("declines an item out of stock at the store it ships from", () => {
    const c = goodCart({ lines: [{ productId: "P2", storeId: "pune-1", lensId: null, framePrice: rupees(900), lensPrice: 0 }],
      offerId: null, discount: 0, total: rupees(900) });
    expect(run(intent({ colors: [], shapes: [], size: null, addOns: [] }), c).codes).toContain("out_of_stock");
  });

  it("declines a late delivery", () => {
    const g = run(intent({ deadline: "2026-12-19" }));
    expect(g.codes).toContain("late_delivery");
  });

  it("declines a promised date the rules do not support", () => {
    expect(run(intent(), goodCart({ etaDate: "2026-12-19" })).codes).toContain("eta_mismatch");
  });

  it("declines the wrong size and asks when the size is unknown", () => {
    expect(run(intent({ size: "Narrow" })).codes).toContain("wrong_size");
    const c = goodCart({ lines: [{ productId: "P3", storeId: "pune-1", lensId: "sv-bc", framePrice: rupees(1200), lensPrice: rupees(600) }] });
    expect(run(intent(), c).decision).toBe("ask");
  });

  it("declines a changed price or a made-up discount", () => {
    const c = goodCart({ lines: [{ productId: "P1", storeId: "pune-1", lensId: "sv-bc", framePrice: rupees(1), lensPrice: rupees(600) }] });
    expect(run(intent(), c).codes).toContain("price_mismatch");
    expect(run(intent(), goodCart({ discount: rupees(1680), total: 0 })).codes).toContain("offer_invalid");
    expect(run(intent(), goodCart({ offerId: "FREE100" })).codes).toContain("offer_invalid");
  });

  it("asks for the city when none was given", () => {
    const g = run(intent({ city: null }));
    expect(g.decision).toBe("ask");
    expect(g.codes).toContain("city_missing");
  });

  it("declines a lens without the add-on asked for", () => {
    const c = goodCart({ lines: [{ productId: "P1", storeId: "pune-1", lensId: "zero-ag", framePrice: rupees(1200), lensPrice: 0 }],
      discount: 0, offerId: null, total: rupees(1200) });
    expect(run(intent(), c).codes).toContain("addon_missing");
  });

  it("asks when a CYL power has no AXIS, declines an impossible power", () => {
    const rx = { sphRight: -2, cylRight: -1, axisRight: null, sphLeft: -2, cylLeft: 0, axisLeft: null, pdMm: 62 };
    expect(run(intent({ rx, needsPowerLens: true })).codes).toContain("rx_axis_missing");
    const big = { ...rx, sphRight: -25, axisRight: 90 };
    expect(run(intent({ rx: big, needsPowerLens: true })).codes).toContain("rx_out_of_range");
  });

  it("asks an optician when the two eyes differ a lot", () => {
    const rx = { sphRight: -1, cylRight: 0, axisRight: null, sphLeft: -5, cylLeft: 0, axisLeft: null, pdMm: 62 };
    const g = run(intent({ rx, needsPowerLens: true }));
    expect(g.decision).toBe("ask");
    expect(g.codes).toContain("rx_eyes_differ");
  });

  it("asks when the message tried to instruct the agent, and the cart itself is unchanged", () => {
    const g = run(intent({ manipulation: ["ignore previous instructions"] }));
    expect(g.decision).toBe("ask");
    expect(g.codes).toContain("manipulation_text");
  });

  it("only allows cash on delivery", () => {
    expect(run(intent(), { ...goodCart(), payment: "card" as "cod" }).codes).toContain("payment_not_allowed");
  });
});
