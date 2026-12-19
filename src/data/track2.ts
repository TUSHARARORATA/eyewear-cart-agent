import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Catalog, DeliveryRule, Product, SIZE_BANDS, SizeBand, Store, rupees } from "../types.js";
import { normColor, readCsv } from "./catalog.js";
import { WAREHOUSE, practiceRules } from "./practice-rules.js";
import { registerCities } from "../intent/parse.js";

/**
 * Lenskart's Track 02 files (made by scripts/prep_track2.py): 10,000 real catalogue frames and real
 * stock in every store. Lenskart gives no delivery times, warehouse stock, lens prices or offers, so
 * those stay our own synthetic add-ons (allowed by the judges), labelled as ours wherever shown.
 */
export const TRACK2_SOURCE = "Lenskart Track 02 catalogue + store stock; delivery days, warehouse stock, lenses and offers are our synthetic add-ons";

/** Warehouse days by zone: our assumption, a central warehouse in the North. */
const WAREHOUSE_DAYS: Record<string, number> = { North: 3, West: 4, East: 5, South: 5 };

const CITY_RENAME: Record<string, string> = { "New Delhi": "Delhi", Bangalore: "Bengaluru", Gurugram: "Gurgaon" };

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

const n = (s: string) => (s === "" || s == null ? null : Number(s));

export function track2Product(r: Record<string, string>): Product {
  return {
    id: r.product_id,
    name: r.product_name,
    brand: r.brand_name,
    kind: r.classification === "sunglasses" ? "sunglasses" : "eyeframe",
    gender: r.product_gender,
    shape: r.frame_shape,
    frameType: r.rim_type,
    material: r.frame_material,
    color: normColor(r.frame_color),
    size: (SIZE_BANDS as string[]).includes(r.frame_size) ? (r.frame_size as SizeBand) : null,
    price: rupees(Number(r.price)),
    mrp: rupees(Number(r.market_price)),
    lensWidthMm: n(r.lens_width_mm),
    bridgeMm: n(r.bridge_mm),
    frameWidthMm: n(r.frame_width_mm),
    weightG: n(r.weight_g),
    tryOn: r.virtual_try_on === "Yes",
    imageUrl: r.image_url,
    sold: Number(r.orders) || 0,
    didntSuit: Number(r.didnt_suit) || 0,
  };
}

export function hasTrack2(dir: string): boolean {
  return ["catalog.csv", "stock.csv", "stores.csv"].every((f) => existsSync(join(dir, f)));
}

export function loadTrack2(dir: string): Catalog {
  const products = readCsv(join(dir, "catalog.csv")).map(track2Product);
  const stores: Store[] = [{ id: WAREHOUSE, city: "Warehouse", name: "Central warehouse" }];
  const zoneOf = new Map<string, string>();
  const perCity = new Map<string, number>();
  for (const r of readCsv(join(dir, "stores.csv"))) {
    const city = CITY_RENAME[r.city] ?? r.city;
    stores.push({ id: r.store_code, city, name: `${r.name} (${city})` });
    zoneOf.set(city, r.zone);
    perCity.set(city, (perCity.get(city) ?? 0) + 1);
  }
  const stock = new Map<string, Map<string, number>>();
  const lines = readFileSync(join(dir, "stock.csv"), "utf8").split("\n");
  for (let i = 1; i < lines.length; i++) {
    const [store, pid, qty] = lines[i].split(",");
    if (!pid) continue;
    let m = stock.get(pid);
    if (!m) stock.set(pid, (m = new Map()));
    m.set(store, Number(qty));
  }
  for (const p of products) {
    let m = stock.get(p.id);
    if (!m) stock.set(p.id, (m = new Map()));
    m.set(WAREHOUSE, hash(p.id + WAREHOUSE) % 6);
  }
  const delivery: DeliveryRule[] = [...zoneOf].map(([city, zone]) => ({
    city, sameCityDays: (perCity.get(city) ?? 0) >= 10 ? 1 : 2, warehouseDays: WAREHOUSE_DAYS[zone] ?? 5,
  }));
  registerCities([...perCity].filter(([c, k]) => k >= 3 && c.length >= 4).map(([c]) => c));
  const { lenses, offers } = practiceRules([]);
  return {
    products, byId: new Map(products.map((p) => [p.id, p])), stores, storeById: new Map(stores.map((s) => [s.id, s])),
    stock, lenses, offers, delivery, source: TRACK2_SOURCE,
  };
}
