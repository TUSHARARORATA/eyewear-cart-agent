import { Cart, Catalog, Intent, LensOption, Paise, Product, fmtRs } from "../types.js";
import { addDays, bestOffer, deliveryDays, lensFitsRx, stockAt } from "./rules.js";

/**
 * Search and cart building, all in code. The catalog never goes into a prompt:
 * hard filters first, then a named weighted score.
 */

/** How much each factor counts when ranking carts that pass every hard rule. Sums to 1. */
export const FACTORS = { price: 0.35, popularity: 0.35, speed: 0.3 };

export interface Option {
  product: Product;
  cart: Cart;
  lens: LensOption | null;
  score: number;
  reason: string;
}

export interface Miss {
  code: "no_match" | "over_budget" | "out_of_stock" | "late" | "no_lens";
  count: number;
}

export interface BuildResult {
  options: Option[];
  /** When nothing fits: why, and the nearest thing that would work. */
  misses: Miss[];
  nearest: string[];
  considered: number;
}

export function matchesAttributes(p: Product, i: Intent): boolean {
  if (i.kind && p.kind !== i.kind) return false;
  if (i.colors.length && !i.colors.some((c) => p.color.includes(c))) return false;
  if (i.shapes.length && !i.shapes.includes(p.shape.toLowerCase())) return false;
  if (i.frameTypes.length && !i.frameTypes.includes(p.frameType.toLowerCase())) return false;
  if (i.gender && p.gender !== i.gender && p.gender !== "Unisex") return false;
  if (i.size && p.size !== i.size) return false;
  return true;
}

/** Cheapest lens that has every add-on asked for and can be made for the power. */
export function chooseLens(cat: Catalog, p: Product, i: Intent): LensOption | null | "none" {
  if (p.kind === "sunglasses" && !i.needsPowerLens) return null;
  const fits = cat.lenses
    .filter((l) => i.addOns.every((a) => l.addOns.includes(a)) && lensFitsRx(l, i.rx))
    .filter((l) => i.needsPowerLens ? l.maxSph > 0 : true)
    .sort((a, b) => a.price - b.price);
  return fits[0] ?? "none";
}

/** Fastest store with stock that can deliver to the city: same-city store first, then warehouse. */
export function chooseStore(cat: Catalog, productId: string, city: string): { storeId: string; days: number } | null {
  let best: { storeId: string; days: number } | null = null;
  for (const s of cat.stores) {
    if (stockAt(cat, productId, s.id) < 1) continue;
    const days = deliveryDays(cat, s.id, city);
    if (days != null && (!best || days < best.days)) best = { storeId: s.id, days };
  }
  return best;
}

export function priceCart(cat: Catalog, p: Product, lens: LensOption | null, storeId: string, city: string, eta: string): Cart {
  const framePrice = p.price;
  const lensPrice = lens?.price ?? 0;
  const gross = framePrice + lensPrice;
  const offer = bestOffer(cat, framePrice, gross);
  return {
    lines: [{ productId: p.id, storeId, lensId: lens?.id ?? null, framePrice, lensPrice }],
    offerId: offer?.offer.id ?? null,
    discount: offer?.discount ?? 0,
    total: gross - (offer?.discount ?? 0),
    etaDate: eta,
    city,
    payment: "cod",
  };
}

function reason(o: { cart: Cart; product: Product; lens: LensOption | null }, i: Intent, cat: Catalog): string {
  const parts = [`${fmtRs(o.cart.total)}${i.budget ? ` of your ${fmtRs(i.budget)} budget` : ""}`];
  const store = cat.stores.find((s) => s.id === o.cart.lines[0].storeId);
  parts.push(`in stock at ${store?.name ?? o.cart.lines[0].storeId}, arrives ${o.cart.etaDate}`);
  if (o.lens) parts.push(o.lens.name);
  if (o.cart.offerId) parts.push(`${fmtRs(o.cart.discount)} off with ${o.cart.offerId}`);
  if (o.product.sold > 1) parts.push(`bought ${o.product.sold} times`);
  return parts.join(", ");
}

export function buildCarts(cat: Catalog, i: Intent, today: string, limit = 3): BuildResult {
  const misses: Record<Miss["code"], number> = { no_match: 0, over_budget: 0, out_of_stock: 0, late: 0, no_lens: 0 };
  const near = { cheapest: null as Option | null, earliest: null as { name: string; eta: string } | null };
  const feasible: Omit<Option, "score" | "reason">[] = [];
  const city = i.city ?? "";

  for (const p of cat.products) {
    if (!matchesAttributes(p, i)) { misses.no_match++; continue; }
    const lens = chooseLens(cat, p, i);
    if (lens === "none") { misses.no_lens++; continue; }
    const store = city ? chooseStore(cat, p.id, city) : null;
    if (city && !store) { misses.out_of_stock++; continue; }
    const eta = store ? addDays(today, store.days) : today;
    const cart = priceCart(cat, p, lens, store?.storeId ?? "warehouse", city, eta);
    if (i.deadline && eta > i.deadline) {
      misses.late++;
      if (!near.earliest || eta < near.earliest.eta) near.earliest = { name: p.name, eta };
      continue;
    }
    if (i.budget != null && cart.total > i.budget) {
      misses.over_budget++;
      if (!near.cheapest || cart.total < near.cheapest.cart.total) near.cheapest = { product: p, cart, lens, score: 0, reason: "" };
      continue;
    }
    feasible.push({ product: p, cart, lens });
  }

  const maxSold = Math.max(1, ...feasible.map((f) => f.product.sold));
  const minTotal = Math.min(...feasible.map((f) => f.cart.total), Infinity);
  const scored: Option[] = feasible.map((f) => {
    const days = (Date.parse(f.cart.etaDate) - Date.parse(today)) / 86400000;
    const factors = {
      price: f.cart.total > 0 ? minTotal / f.cart.total : 1,
      popularity: f.product.sold / maxSold,
      speed: 1 / (1 + days),
    };
    const score = 100 * (FACTORS.price * factors.price + FACTORS.popularity * factors.popularity + FACTORS.speed * factors.speed);
    return { ...f, score: Math.round(score * 10) / 10, reason: reason(f, i, cat) };
  });
  scored.sort((a, b) => b.score - a.score || a.cart.total - b.cart.total || a.product.id.localeCompare(b.product.id));

  const nearest: string[] = [];
  if (!scored.length) {
    if (near.cheapest) nearest.push(`cheapest match is ${fmtRs(near.cheapest.cart.total)} (${near.cheapest.product.name})`);
    if (near.earliest) nearest.push(`earliest match arrives ${near.earliest.eta}`);
  }
  return {
    options: scored.slice(0, limit),
    misses: (Object.entries(misses) as [Miss["code"], number][]).filter(([, n]) => n > 0).map(([code, count]) => ({ code, count })),
    nearest,
    considered: cat.products.length,
  };
}

export type { Paise };
