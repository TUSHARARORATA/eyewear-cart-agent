import { Cart, Catalog, Face, Intent, LensOption, Paise, Product, fmtDay, fmtRs, fmtStore } from "../types.js";
import { StyleFit, styleFit } from "../style/style.js";
import { WAREHOUSE } from "../data/practice-rules.js";
import { METALLIC } from "../intent/parse.js";
import { addDays, bestOffer, deliveryDays, deliveryRule, lensFitsRx, stockAt, storesIn } from "./rules.js";

/**
 * Search and cart building, all in code. The catalog never goes into a prompt:
 * hard filters first, then a named weighted score.
 */

/** How much each factor counts when ranking carts that pass every hard rule. Sums to 1. */
export const FACTORS = { price: 0.35, popularity: 0.35, speed: 0.3, style: 0 };
/** When we know the shopper's face, the stylist's evidence counts most. Sums to 1. */
export const FACTORS_WITH_FACE = { price: 0.2, popularity: 0.2, speed: 0.2, style: 0.4 };

export interface Option {
  product: Product;
  cart: Cart;
  lens: LensOption | null;
  score: number;
  reason: string;
  style: StyleFit;
  /** Where it sits in the lineup a salesman shows: best match, a step up, the best price. */
  label?: "Best match" | "Premium pick" | "Best value" | "Also a good match";
}

/** A premium pick must cost at least this much more than the best match. */
export const PREMIUM_STEP = 1.5;

/**
 * Three carts like a good salesman shows them: the best match, a clearly pricier option that
 * still scores well, and the cheapest. Falls back to the next best by score.
 */
export function lineup<T extends { score: number; cart: Cart; product: Product }>(scored: T[], limit: number): (T & { label: Option["label"] })[] {
  if (!scored.length) return [];
  const used = new Set<T>();
  const looks = new Set<string>();
  const look = (o: T) => `${o.product.shape}|${o.product.color}`;
  const take = (o: T | undefined, label: Option["label"]) => (o && !used.has(o) ? (used.add(o), looks.add(look(o)), [{ ...o, label }]) : []);
  /** A stylist shows range: prefer a shape or colour not already on screen, else the first that qualifies. */
  const varied = (ok: (o: T) => boolean, order: T[] = scored) => order.find((o) => ok(o) && !used.has(o) && !looks.has(look(o))) ?? order.find((o) => ok(o) && !used.has(o));
  const best = scored[0];
  const cheapest = Math.min(...scored.map((o) => o.cart.total));
  const out = [
    ...take(best, "Best match"),
    ...take(varied((o) => o.cart.total >= best.cart.total * PREMIUM_STEP), "Premium pick"),
    ...take(varied((o) => o.cart.total === cheapest), "Best value"),
  ];
  while (out.length < limit) {
    const o = varied(() => true);
    if (!o) break;
    out.push(...take(o, "Also a good match"));
  }
  return out.slice(0, limit);
}

export interface Miss {
  code: "no_match" | "over_budget" | "out_of_stock" | "late" | "no_lens" | "wrong_size";
  count: number;
}

/** Frame width against the face's fit window. null when either is unknown. */
export function fitsFace(p: Product, face: Face | undefined): boolean | null {
  if (!face || face.fitMinMm == null || face.fitMaxMm == null || p.frameWidthMm == null) return null;
  return p.frameWidthMm >= face.fitMinMm && p.frameWidthMm <= face.fitMaxMm;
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
  const brand = p.brand.toLowerCase().replace(/ online$/, "");
  if (i.brands?.length && !i.brands.some((b) => brand === b || brand.startsWith(`${b} `))) return false;
  const material = (p.material ?? "").toLowerCase();
  if (i.materials?.length && !i.materials.some((m) => (m === "metal" ? METALLIC.test(material) && !/non/.test(material) : material.includes(m)))) return false;
  if (i.avoidMetal && METALLIC.test(material) && !/non/.test(material)) return false;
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
  const rule = deliveryRule(cat, city);
  if (!rule) return null;
  const local = storesIn(cat, city);
  let best: { storeId: string; days: number } | null = null;
  for (const [storeId, qty] of cat.stock.get(productId) ?? []) {
    if (qty < 1) continue;
    const days = storeId === WAREHOUSE ? rule.warehouseDays : local.has(storeId) ? rule.sameCityDays : null;
    if (days != null && (!best || days < best.days || (days === best.days && storeId < best.storeId))) best = { storeId, days };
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

function reason(o: { cart: Cart; product: Product; lens: LensOption | null; style: StyleFit }, i: Intent, cat: Catalog, today: string): string {
  const parts = [`${fmtRs(o.cart.total)}${i.budget ? ` of your ${fmtRs(i.budget)} budget` : ""}`];
  if (o.style.why) parts.unshift(o.style.why);
  if (fitsFace(o.product, i.face)) parts.push(`${o.product.frameWidthMm} mm wide, fits your face`);
  const store = cat.storeById?.get(o.cart.lines[0].storeId) ?? cat.stores.find((s) => s.id === o.cart.lines[0].storeId);
  parts.push(i.city ? `in stock at ${fmtStore(store?.name ?? o.cart.lines[0].storeId)}, arrives ${fmtDay(o.cart.etaDate, today)}` : "in stock; delivery date once you tell me the city");
  if (o.lens) parts.push(o.lens.name);
  if (o.cart.offerId) parts.push(`${fmtRs(o.cart.discount)} off with ${o.cart.offerId}`);
  if (o.product.sold > 1) parts.push(`bought ${o.product.sold} times`);
  return parts.join(", ");
}

export function buildCarts(cat: Catalog, i: Intent, today: string, limit = 3): BuildResult {
  const misses: Record<Miss["code"], number> = { no_match: 0, over_budget: 0, out_of_stock: 0, late: 0, no_lens: 0, wrong_size: 0 };
  const near = { cheapest: null as Option | null, earliest: null as { name: string; eta: string } | null };
  const feasible: Omit<Option, "score" | "reason" | "style">[] = [];
  const city = i.city ?? "";

  for (const p of cat.products) {
    if (!matchesAttributes(p, i)) { misses.no_match++; continue; }
    if (fitsFace(p, i.face) === false) { misses.wrong_size++; continue; }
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
      if (!near.cheapest || cart.total < near.cheapest.cart.total) near.cheapest = { product: p, cart, lens, score: 0, reason: "", style: styleFit(undefined, p) };
      continue;
    }
    if ((i.priceBelow != null && cart.total >= i.priceBelow) || (i.priceAbove != null && cart.total <= i.priceAbove)) { misses.no_match++; continue; }
    feasible.push({ product: p, cart, lens });
  }

  const maxSold = Math.max(1, ...feasible.map((f) => f.product.sold));
  const minTotal = Math.min(...feasible.map((f) => f.cart.total), Infinity);
  const maxTotal = Math.max(...feasible.map((f) => f.cart.total), 1);
  const W = i.face ? FACTORS_WITH_FACE : FACTORS;
  const scored = feasible.map((f) => {
    const days = (Date.parse(f.cart.etaDate) - Date.parse(today)) / 86400000;
    const style = styleFit(i.face, f.product);
    const factors = {
      price: i.premium ? f.cart.total / maxTotal : f.cart.total > 0 ? minTotal / f.cart.total : 1,
      popularity: Math.log1p(f.product.sold) / Math.log1p(maxSold),
      speed: 1 / (1 + days),
      style: style.score,
    };
    const score = 100 * (W.price * factors.price + W.popularity * factors.popularity + W.speed * factors.speed + W.style * factors.style);
    return { ...f, style, score: Math.round(score * 10) / 10 };
  });
  scored.sort((a, b) => (i.premium ? b.cart.total - a.cart.total : 0) || b.score - a.score || a.cart.total - b.cart.total || a.product.id.localeCompare(b.product.id));
  const top: Option[] = lineup(scored, limit).map((o) => ({ ...o, reason: reason(o, i, cat, today) }));

  const nearest: string[] = [];
  if (!scored.length) {
    if (near.cheapest) nearest.push(`cheapest match is ${fmtRs(near.cheapest.cart.total)} (${near.cheapest.product.name})`);
    if (near.earliest) nearest.push(`earliest match arrives ${fmtDay(near.earliest.eta, today)}`);
  }
  return {
    options: top,
    misses: (Object.entries(misses) as [Miss["code"], number][]).filter(([, n]) => n > 0).map(([code, count]) => ({ code, count })),
    nearest,
    considered: cat.products.length,
  };
}

export type { Paise };
