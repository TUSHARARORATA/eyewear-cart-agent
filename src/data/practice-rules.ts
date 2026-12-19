import { DeliveryRule, LensOption, Offer, Product, Store, rupees } from "../types.js";
import type { Rules } from "./catalog.js";

/**
 * Stand-in stores, stock, lenses, offers and delivery times, used only until Lenskart's
 * Track 04 files are loaded. Deterministic (seeded by product id) so tests are repeatable.
 * Every value here is ours, not Lenskart's.
 */
export const PRACTICE_SOURCE = "practice rules (stand-in until Track 04 data)";

const CITIES = ["Pune", "Mumbai", "Bengaluru", "Delhi", "Hyderabad", "Chennai", "Kolkata"];

export const WAREHOUSE = "warehouse";

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function practiceRules(products: Product[]): Rules {
  const stores: Store[] = [{ id: WAREHOUSE, city: "Warehouse", name: "Central warehouse" }];
  for (const city of CITIES) {
    for (const n of [1, 2]) {
      stores.push({ id: `${city.toLowerCase()}-${n}`, city, name: `${city} store ${n}` });
    }
  }
  const stock = new Map<string, Map<string, number>>();
  for (const p of products) {
    const m = new Map<string, number>();
    for (const s of stores) {
      const h = hash(p.id + s.id);
      m.set(s.id, s.id === WAREHOUSE ? h % 6 : h % 10 < 6 ? 0 : (h % 3) + 1);
    }
    stock.set(p.id, m);
  }
  const lenses: LensOption[] = [
    { id: "zero-ag", name: "Zero power, anti-glare", addOns: ["anti-glare"], price: rupees(0), maxSph: 0, maxCyl: 0 },
    { id: "zero-bc", name: "Zero power, blue-cut", addOns: ["blue-cut", "anti-glare"], price: rupees(500), maxSph: 0, maxCyl: 0 },
    { id: "sv-ag", name: "Single vision 1.56, anti-glare", addOns: ["anti-glare"], price: rupees(600), maxSph: 6, maxCyl: 2 },
    { id: "sv-bc", name: "Single vision 1.56, blue-cut", addOns: ["blue-cut", "anti-glare"], price: rupees(1000), maxSph: 6, maxCyl: 2 },
    { id: "thin-bc", name: "Thin 1.67, blue-cut", addOns: ["blue-cut", "anti-glare", "thin"], price: rupees(2500), maxSph: 10, maxCyl: 4 },
    { id: "photo", name: "Single vision photochromic", addOns: ["photochromic", "anti-glare"], price: rupees(1800), maxSph: 6, maxCyl: 2 },
  ];
  const offers: Offer[] = [
    { id: "FRAME10", title: "10% off the frame on orders over Rs 1,500", percentOff: 10, minOrder: rupees(1500), appliesTo: "frame" },
    { id: "FLAT300", title: "Rs 300 off orders over Rs 3,000", flatOff: rupees(300), minOrder: rupees(3000), appliesTo: "order" },
  ];
  const delivery: DeliveryRule[] = CITIES.map((city, i) => ({ city, sameCityDays: 1 + (i % 2), warehouseDays: 4 + (i % 3) }));
  return { stores, stock, lenses, offers, delivery, source: PRACTICE_SOURCE };
}
