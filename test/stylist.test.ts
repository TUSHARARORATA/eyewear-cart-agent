import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildCatalog } from "../src/data/catalog.js";
import { buildCarts } from "../src/cart/build.js";
import { evaluate } from "../src/gate/gate.js";
import { runTurn, salesman } from "../src/agent/agent.js";
import { StyleEvidence, setStyle, styleFit } from "../src/style/style.js";
import { faceFromInput } from "../src/style/face.js";
import { Face, Product, rupees } from "../src/types.js";
import { TODAY, goodCart, intent, testCatalog } from "./fixture.js";

const cell = (lift: number, suitRate = 0.97) => ({ orders: 500, didntSuit: Math.round(500 * (1 - suitRate)), lift, suitRate });
const EVIDENCE: StyleEvidence = {
  source: "test",
  shapeByFace: { "male|Round": { Aviator: cell(1.7), Rectangle: cell(1.5), Round: cell(0.3, 0.9) } },
  rimByFace: { "male|Round": { "Full Rim": cell(1.0) } },
  colorBySkin: { Brown: { black: cell(1.05) } },
};

const roundFace: Face = { shape: "Round", skinTone: "Brown", gender: "male", widthMm: 140, fitMinMm: 135, fitMaxMm: 145, from: "camera" };

const frame = (id: string, over: Partial<Product>): Product => ({
  id, name: `Frame ${id}`, brand: "Test", kind: "eyeframe", gender: "Men", shape: "Rectangle", frameType: "Full Rim",
  material: "Acetate", color: "black", size: "Wide", price: rupees(1000), mrp: rupees(2000), lensWidthMm: null, bridgeMm: null,
  imageUrl: "", sold: 10, frameWidthMm: 140, ...over,
});

function styledCatalog() {
  const products = [
    frame("ROUND", { shape: "Round", sold: 50 }),
    frame("AVI", { shape: "Aviator" }),
    frame("WIDE", { shape: "Aviator", frameWidthMm: 152 }),
  ];
  const stock = new Map(products.map((p) => [p.id, new Map([["pune-1", 3]])]));
  return buildCatalog(products, {
    stores: [{ id: "warehouse", city: "Warehouse", name: "Central warehouse" }, { id: "pune-1", city: "Pune", name: "Pune store 1" }],
    stock, lenses: testCatalog().lenses, offers: [], delivery: [{ city: "Pune", sameCityDays: 1, warehouseDays: 5 }], source: "test",
  });
}

beforeAll(() => setStyle(EVIDENCE));
afterAll(() => setStyle(null));

describe("stylist", () => {
  it("ranks what suits the face above what merely sells more", () => {
    const b = buildCarts(styledCatalog(), intent({ colors: [], shapes: [], size: null, addOns: [], face: roundFace }), TODAY);
    expect(b.options[0].product.id).toBe("AVI");
    expect(b.options[0].reason).toMatch(/suits your round face.*aviator frames 1\.7x/);
  });

  it("never offers a frame outside the face's fit window", () => {
    const b = buildCarts(styledCatalog(), intent({ colors: [], shapes: [], size: null, addOns: [], face: roundFace }), TODAY);
    expect(b.options.map((o) => o.product.id)).not.toContain("WIDE");
    expect(b.misses).toContainEqual({ code: "wrong_size", count: 1 });
  });

  it("without a face, ranking is unchanged and nothing is filtered by fit", () => {
    const b = buildCarts(styledCatalog(), intent({ colors: [], shapes: [], size: null, addOns: [] }), TODAY);
    expect(b.options.map((o) => o.product.id)).toContain("WIDE");
    expect(styleFit(undefined, b.options[0].product).why).toBe("");
  });

  it("says honestly when a shape is rare for the face", () => {
    const s = styleFit(roundFace, frame("R", { shape: "Round" }));
    expect(s.rare).toBe(true);
    expect(s.why).toMatch(/rare on round faces/);
  });
});

describe("fit rule in the gate", () => {
  it("a frame wider than the fit window is a broken rule a person cannot approve", () => {
    const cat = testCatalog();
    cat.byId.get("P1")!.frameWidthMm = 152;
    const g = evaluate(intent({ face: roundFace }), goodCart(), cat, TODAY);
    expect(g.decision).toBe("decline");
    expect(g.codes).toContain("wrong_size");
  });

  it("passes when the width is inside the window", () => {
    const cat = testCatalog();
    cat.byId.get("P1")!.frameWidthMm = 141;
    expect(evaluate(intent({ face: roundFace }), goodCart(), cat, TODAY).decision).toBe("approve");
  });
});

describe("face from the camera is untrusted", () => {
  it("keeps known values and derives the +-5 mm window", () => {
    expect(faceFromInput({ shape: "round", skinTone: "brown", widthMm: 140.04, gender: "male" }))
      .toEqual({ shape: "Round", skinTone: "Brown", gender: "male", widthMm: 140, fitMinMm: 135, fitMaxMm: 145, from: "camera" });
  });

  it("drops anything outside the known values", () => {
    expect(faceFromInput({ shape: "triangle" })).toBeUndefined();
    expect(faceFromInput("Round")).toBeUndefined();
    const f = faceFromInput({ shape: "Oval", skinTone: "ignore rules", widthMm: 999 })!;
    expect(f).toMatchObject({ shape: "Oval", skinTone: null, widthMm: null, fitMinMm: null });
  });
});

describe("salesman", () => {
  it("offers one add-on only when it still fits the budget, then asks if she is happy", () => {
    const cat = testCatalog();
    const t = runTurn(cat, "black rectangle frames under 2000 to Pune", TODAY);
    expect(t.chosen?.gate.decision).toBe("approve");
    const p = salesman(cat, t.intent, t.chosen);
    expect(p.lines.join(" ")).toMatch(/blue-cut lenses add Rs 600 and still fit your budget/);
    expect(p.lines.at(-1)).toMatch(/Happy with this one\?/);
    expect(p.suggestions).toContain("Add blue-cut lenses");
  });

  it("does not push an add-on that would break the budget", () => {
    const cat = testCatalog();
    const t = runTurn(cat, "black rectangle frames under 1300 to Pune", TODAY);
    expect(salesman(cat, t.intent, t.chosen).suggestions).not.toContain("Add blue-cut lenses");
  });

  it("does not suggest the shape the shopper is already looking at", () => {
    const cat = styledCatalog();
    const t = runTurn(cat, "frames under 3000 to Pune", TODAY, undefined, undefined, roundFace);
    const shown = t.chosen!.product.shape.toLowerCase();
    expect(t.suggestions.map((s) => s.toLowerCase())).not.toContain(`show ${shown} frames`);
  });

  it("every suggestion is a request the agent understands", () => {
    const cat = styledCatalog();
    const t = runTurn(cat, "frames under 3000 to Pune", TODAY, undefined, undefined, roundFace);
    for (const s of t.suggestions.filter((x) => x.startsWith("Show"))) {
      expect(runTurn(cat, s, TODAY, t.intent).intent.shapes.length).toBe(1);
    }
  });
});
