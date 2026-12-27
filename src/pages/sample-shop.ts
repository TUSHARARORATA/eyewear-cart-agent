import { Catalog, Product, SizeBand, Store, rupees } from "../types.js";
import type { Customer } from "../data/customers.js";
import { WAREHOUSE, practiceRules } from "../data/practice-rules.js";
import { registerCities } from "../intent/parse.js";
import { drawFrame } from "./draw-frame.js";

/**
 * A small shop invented for the static copy. Every brand, model, price, store, stock count and
 * shopper here is made up, and the frame pictures are drawn in code. No Lenskart data.
 */
export const SAMPLE_SOURCE = "invented sample catalogue, stores and stock; no real products";

const WIDTH: Record<SizeBand, number> = { "Extra Narrow": 123, Narrow: 129, Medium: 135, Wide: 141, "Extra Wide": 147 };
const SIZE: Record<string, SizeBand> = { XN: "Extra Narrow", N: "Narrow", M: "Medium", W: "Wide", XW: "Extra Wide" };
const RIM: Record<string, string> = { full: "Full Rim", half: "Half Rim", none: "Rimless" };

// shape | colour | rim | size | price in Rs | material | who | sunglasses
const ROWS = `
Rectangle|black|full|W|1250|Acetate
Rectangle|black|full|M|1100|TR90
Rectangle|black|full|XW|1890|Titanium
Rectangle|black|half|N|1390|Stainless Steel
Rectangle|blue|full|W|1190|TR90
Rectangle|blue|full|M|1450|Acetate
Rectangle|brown|full|M|1290|Acetate
Rectangle|grey|full|W|1590|TR90
Rectangle|transparent|full|M|990|Polycarbonate
Rectangle|gold|half|M|1790|Stainless Steel
Rectangle|silver|none|W|1690|Titanium
Rectangle|tortoise|full|N|1350|Acetate
Square|black|full|M|1290|Acetate
Square|black|full|W|2490|Titanium
Square|grey|half|M|1390|Stainless Steel
Square|grey|full|W|1490|TR90
Square|tortoise|full|W|1690|Acetate
Square|blue|full|M|1190|TR90
Square|transparent|full|W|1150|Polycarbonate
Square|green|full|M|1390|Acetate
Round|black|full|M|990|TR90
Round|black|full|N|1290|Acetate
Round|black|full|W|2290|Titanium
Round|gold|full|M|1590|Stainless Steel
Round|gold|full|W|1990|Titanium
Round|silver|full|M|1490|Stainless Steel
Round|brown|full|M|1190|Acetate
Round|tortoise|full|M|1390|Acetate
Round|tortoise|full|W|1890|Acetate
Round|blue|full|M|1090|TR90
Round|red|full|M|1290|Acetate
Round|pink|full|N|1190|TR90|Women
Round|transparent|full|N|890|Polycarbonate
Round|rose gold|none|M|1690|Stainless Steel|Women
Cat Eye|black|full|M|1350|Acetate|Women
Cat Eye|brown|full|M|1190|Acetate|Women
Cat Eye|tortoise|full|M|1490|Acetate|Women
Cat Eye|tortoise|full|N|1290|TR90|Women
Cat Eye|red|full|M|1390|Acetate|Women
Cat Eye|purple|full|N|1290|TR90|Women
Cat Eye|white|full|M|1590|Acetate|Women
Aviator|gold|full|M|1790|Stainless Steel
Aviator|silver|full|W|1690|Stainless Steel
Aviator|black|full|W|1490|Stainless Steel
Geometric|transparent|full|M|1290|Polycarbonate
Geometric|gold|full|M|1590|Stainless Steel
Geometric|black|full|W|1390|Acetate
Oval|blue|full|M|1190|TR90
Oval|blue|full|N|990|TR90
Oval|tortoise|full|M|1390|Acetate
Oval|silver|none|M|1490|Titanium
Oval|gold|half|N|1390|Stainless Steel
Clubmaster|brown|half|M|1590|Acetate
Clubmaster|black|half|W|1690|Acetate
Clubmaster|tortoise|half|W|1790|Acetate
Aviator|gold|full|M|450|Metal|Unisex|sun
Aviator|gold|full|W|1290|Stainless Steel|Unisex|sun
Aviator|black|full|W|1190|Stainless Steel|Unisex|sun
Aviator|black|full|M|2190|Titanium|Unisex|sun
Aviator|silver|full|W|1490|Stainless Steel|Men|sun
Square|black|full|W|1190|TR90|Unisex|sun
Square|brown|full|M|1390|Acetate|Unisex|sun
Round|grey|full|M|1090|TR90|Unisex|sun
Round|black|full|M|1290|Acetate|Unisex|sun
Cat Eye|black|full|M|1390|Acetate|Women|sun
Rectangle|black|full|W|990|Polycarbonate|Unisex|sun
Rectangle|blue|half|W|1390|Stainless Steel
Rectangle|blue|full|W|1290|Acetate
Rectangle|silver|half|M|1490|Stainless Steel
Aviator|gold|full|W|490|Metal|Unisex|sun
Cat Eye|blue|full|M|1290|Acetate|Women`.trim().split("\n");

const BRANDS = ["Juniper Sample", "Monsoon Sample", "Quill Sample"];
const title = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());

const products: Product[] = ROWS.map((row, n) => {
  const [shape, color, rim, size, price, material, gender = "Unisex", sun] = row.split("|");
  const kind = sun ? "sunglasses" : "eyeframe";
  const brand = BRANDS[n % BRANDS.length];
  return {
    id: `S${101 + n}`, name: `${brand} ${101 + n}: ${title(color)} ${shape}${sun ? " Sunglasses" : ""}`, brand, kind, gender, shape,
    frameType: RIM[rim], material, color, size: SIZE[size], price: rupees(Number(price)), mrp: rupees(Number(price)),
    lensWidthMm: null, bridgeMm: null, frameWidthMm: WIDTH[SIZE[size]], imageUrl: drawFrame(shape, color, rim, !!sun), sold: 0,
  };
});

const CITIES = ["Pune", "Mumbai", "Bengaluru", "Delhi", "Hyderabad", "Chennai", "Kolkata", "Ahmedabad", "Jaipur", "Lucknow", "Guwahati", "Kochi"];

function sampleCatalog(): Catalog {
  registerCities(CITIES);
  const stores: Store[] = [{ id: WAREHOUSE, city: "Warehouse", name: "Central sample warehouse" },
    ...CITIES.map((city) => ({ id: `${city.toLowerCase()}-1`, city, name: `${city} sample store` }))];
  // Every fourth frame is missing from any one store and ships from the warehouse.
  const stock = new Map(products.map((p, n) => [p.id, new Map(stores.map((s, k) => [s.id, k === 0 ? 4 : (n + k) % 4 === 3 ? 0 : 1 + ((n * 7 + k) % 3)]))]));
  const { lenses, offers } = practiceRules([]);
  return {
    products, byId: new Map(products.map((p) => [p.id, p])), stores, storeById: new Map(stores.map((s) => [s.id, s])), stock, lenses, offers,
    delivery: CITIES.map((city, k) => ({ city, sameCityDays: 1, warehouseDays: 3 + (k % 3) })), source: SAMPLE_SOURCE,
  };
}

let cached: Catalog | null = null;
export const loadCatalog = (): Catalog => (cached ??= sampleCatalog());
export const normColor = (c: string): string => c.toLowerCase();

const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

function shopper(id: string, name: string, city: string, shape: string, gender: "male" | "female", widthMm: number, rxAgeDays: number, rx: [number, number, number | null, number, number, number | null, number], bought: string[]): Customer {
  const [sphRight, cylRight, axisRight, sphLeft, cylLeft, axisLeft, pdMm] = rx;
  return {
    id, name, city, usualSize: null,
    face: { shape, skinTone: null, gender, widthMm, fitMinMm: widthMm - 5, fitMaxMm: widthMm + 5, from: "told us" },
    lastRx: { rx: { sphRight, cylRight, axisRight, sphLeft, cylLeft, axisLeft, pdMm }, date: daysAgo(rxAgeDays) },
    purchases: bought.map((pid, i) => { const p = loadCatalog().byId.get(pid)!; return { date: daysAgo(rxAgeDays + 200 * i), productId: pid, shape: p.shape, color: p.color, size: p.size }; }),
  };
}

/** Made-up returning shoppers, so memory ("same power as last time") can be tried. */
export function loadCustomers(): Map<string, Customer> {
  const all = [
    shopper("sample-1", "Sample shopper A", "Pune", "Round", "female", 136, 120, [-2.25, -0.5, 90, -2, 0, null, 62], ["S113", "S135"]),
    shopper("sample-2", "Sample shopper B", "Mumbai", "Square", "male", 143, 60, [-1.5, 0, null, -1.75, 0, null, 64], ["S123"]),
    shopper("sample-3", "Sample shopper C (old prescription)", "Delhi", "Heart", "female", 133, 500, [-3, -0.75, 170, -2.75, -0.5, 10, 61], ["S136", "S126"]),
  ];
  return new Map(all.map((c) => [c.id, c]));
}
