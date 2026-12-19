import { buildCatalog } from "../src/data/catalog.js";
import { Cart, Catalog, Intent, Product, rupees } from "../src/types.js";

const frame = (id: string, over: Partial<Product> = {}): Product => ({
  id, name: `Frame ${id}`, brand: "Test", kind: "eyeframe", gender: "Men", shape: "Rectangle",
  frameType: "Full Rim", material: "Acetate", color: "black", size: "Wide", price: rupees(1200),
  mrp: rupees(2000), lensWidthMm: null, bridgeMm: null, imageUrl: "", sold: 1, ...over,
});

export const TODAY = "2026-12-19"; // a Saturday

export function testCatalog(): Catalog {
  const products = [
    frame("P1"),
    frame("P2", { color: "blue", shape: "Round", size: "Medium", price: rupees(900) }),
    frame("P3", { size: null }),
  ];
  const stock = new Map([
    ["P1", new Map([["pune-1", 2], ["warehouse", 5]])],
    ["P2", new Map([["pune-1", 0], ["warehouse", 1]])],
    ["P3", new Map([["pune-1", 1]])],
  ]);
  return buildCatalog(products, {
    stores: [
      { id: "warehouse", city: "Warehouse", name: "Central warehouse" },
      { id: "pune-1", city: "Pune", name: "Pune store 1" },
    ],
    stock,
    lenses: [
      { id: "zero-ag", name: "Zero power", addOns: ["anti-glare"], price: 0, maxSph: 0, maxCyl: 0 },
      { id: "sv-bc", name: "Single vision blue-cut", addOns: ["blue-cut", "anti-glare"], price: rupees(600), maxSph: 6, maxCyl: 2 },
    ],
    offers: [{ id: "FRAME10", title: "10% off the frame over Rs 1,500", percentOff: 10, minOrder: rupees(1500), appliesTo: "frame" }],
    delivery: [{ city: "Pune", sameCityDays: 1, warehouseDays: 5 }],
    source: "test",
  });
}

export function intent(over: Partial<Intent> = {}): Intent {
  return {
    colors: ["black"], shapes: ["rectangle"], frameTypes: [], kind: "eyeframe", gender: null, size: "Wide",
    budget: rupees(2000), addOns: ["blue-cut"], city: "Pune", deadline: "2026-12-25", rx: null,
    needsPowerLens: false, wantedCode: null, manipulation: [], raw: "", ...over,
  };
}

/** P1 from Pune store with a blue-cut lens: Rs 1,200 + Rs 600 = Rs 1,800, 10% frame offer = Rs 120 off. */
export function goodCart(over: Partial<Cart> = {}): Cart {
  return {
    lines: [{ productId: "P1", storeId: "pune-1", lensId: "sv-bc", framePrice: rupees(1200), lensPrice: rupees(600) }],
    offerId: "FRAME10", discount: rupees(120), total: rupees(1680), etaDate: "2026-12-20", city: "Pune", payment: "cod", ...over,
  };
}
