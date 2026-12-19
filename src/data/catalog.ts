import { readFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse } from "csv-parse/sync";
import {
  Catalog, DeliveryRule, LensOption, Offer, Product, SIZE_BANDS, SizeBand, Store, rupees,
} from "../types.js";
import { practiceRules } from "./practice-rules.js";
import { hasTrack2, loadTrack2 } from "./track2.js";

/** Data lives outside the repo (it is Lenskart's and confidential). */
export const DATA_DIR = resolve(process.env.DATA_DIR ?? join(process.cwd(), "../../data"));
export const SHARED_CSV = "odin_synthetic_customers_real_catalog.csv";

type Row = Record<string, string>;

export function readCsv(path: string): Row[] {
  const text = readFileSync(path, "utf8").replace(/^\uFEFF/, "");
  return parse(text, { columns: true, skip_empty_lines: true }) as Row[];
}

/** Catalog colour names that mean a plain colour a shopper would say. */
const COLOR_FAMILY: [RegExp, string][] = [
  [/\b(demi|havana)\b/, "tortoise"],
  [/\bgunmetal\b/, "grey"],
  [/\b(crystal|clear)\b/, "transparent"],
  [/\bmaroon\b/, "red"],
  [/\bviolet\b/, "purple"],
  [/\bnavy\b/, "blue"],
  [/\bgolden\b/, "gold"],
];

export function normColor(c: string): string {
  const base = c.toLowerCase().replace(/gray/g, "grey").replace(/\s+/g, " ").trim();
  const extra = COLOR_FAMILY.filter(([re, fam]) => re.test(base) && !base.includes(fam)).map(([, fam]) => fam);
  return [base, ...extra].join(" ").trim();
}

function band(s: string): SizeBand | null {
  return (SIZE_BANDS as string[]).includes(s) ? (s as SizeBand) : null;
}

function num(s: string | undefined): number | null {
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function productFromRow(r: Row): Product {
  return {
    id: r.product_id,
    name: r.product_name,
    brand: r.brand_name,
    kind: r.classification === "sunglasses" ? "sunglasses" : "eyeframe",
    gender: r.product_gender,
    shape: r.frame_shape,
    frameType: r.frame_type,
    material: r.frame_material,
    color: normColor(r.frame_color),
    size: band(r.frame_size),
    price: rupees(Number(r.lenskart_price)),
    mrp: rupees(Number(r.market_price)),
    lensWidthMm: num(r.catalog_lens_width_mm),
    bridgeMm: num(r.catalog_bridge_mm),
    imageUrl: r.image_url,
    sold: 0,
  };
}

/** One product per id from the purchase file (each row is a purchase). */
export function productsFromPurchases(rows: Row[]): Product[] {
  const seen = new Map<string, Product>();
  for (const r of rows) {
    if (!r.product_id) continue;
    const p = seen.get(r.product_id) ?? productFromRow(r);
    p.sold += 1;
    seen.set(r.product_id, p);
  }
  return [...seen.values()];
}

export interface Rules {
  stores: Store[];
  stock: Map<string, Map<string, number>>;
  lenses: LensOption[];
  offers: Offer[];
  delivery: DeliveryRule[];
  source: string;
}

export function buildCatalog(products: Product[], rules: Rules): Catalog {
  return { products, byId: new Map(products.map((p) => [p.id, p])), storeById: new Map(rules.stores.map((s) => [s.id, s])), ...rules };
}

let cached: Catalog | null = null;

/** Track 02's full catalogue and store stock when prepared; else the 757 frames of the shared file. */
export function loadCatalog(): Catalog {
  if (cached) return cached;
  const t2 = join(DATA_DIR, "track2");
  if (process.env.CATALOG !== "shared" && hasTrack2(t2)) return (cached = loadTrack2(t2));
  const shared = join(DATA_DIR, SHARED_CSV);
  if (!existsSync(shared)) throw new Error(`Data file not found: ${shared}. Set DATA_DIR.`);
  const products = productsFromPurchases(readCsv(shared));
  cached = buildCatalog(products, practiceRules(products));
  return cached;
}
