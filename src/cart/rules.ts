import { Catalog, LensOption, Offer, Paise, Rx } from "../types.js";
import { WAREHOUSE } from "../data/practice-rules.js";

/** Shared commerce rules. Pure functions of the catalog, so the gate can re-derive every number. */

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function stockAt(cat: Catalog, productId: string, storeId: string): number {
  return cat.stock.get(productId)?.get(storeId) ?? 0;
}

export function storeCity(cat: Catalog, storeId: string): string | null {
  return (cat.storeById?.get(storeId) ?? cat.stores.find((s) => s.id === storeId))?.city ?? null;
}

/** Days to deliver from a store to a city, or null when that route is not served. */
const ruleIndex = new WeakMap<Catalog["delivery"], Map<string, Catalog["delivery"][number]>>();

export function deliveryRule(cat: Catalog, city: string): Catalog["delivery"][number] | undefined {
  let idx = ruleIndex.get(cat.delivery);
  if (!idx) ruleIndex.set(cat.delivery, (idx = new Map(cat.delivery.map((d) => [d.city.toLowerCase(), d]))));
  return idx.get(city.toLowerCase());
}

const cityStores = new WeakMap<Catalog["stores"], Map<string, Set<string>>>();
/** Ids of the stores in a city. */
export function storesIn(cat: Catalog, city: string): Set<string> {
  let idx = cityStores.get(cat.stores);
  if (!idx) {
    idx = new Map();
    for (const s of cat.stores) {
      const k = s.city.toLowerCase();
      if (!idx.has(k)) idx.set(k, new Set());
      idx.get(k)!.add(s.id);
    }
    cityStores.set(cat.stores, idx);
  }
  return idx.get(city.toLowerCase()) ?? new Set();
}

export function deliveryDays(cat: Catalog, storeId: string, city: string): number | null {
  const rule = deliveryRule(cat, city);
  if (!rule) return null;
  if (storeId === WAREHOUSE) return rule.warehouseDays;
  return storeCity(cat, storeId)?.toLowerCase() === city.toLowerCase() ? rule.sameCityDays : null;
}

export function maxAbs(...xs: number[]): number {
  return Math.max(...xs.map((x) => Math.abs(x)));
}

export function lensFitsRx(lens: LensOption, rx: Rx | null): boolean {
  if (!rx) return true;
  return maxAbs(rx.sphRight, rx.sphLeft) <= lens.maxSph && maxAbs(rx.cylRight, rx.cylLeft) <= lens.maxCyl;
}

export function offerDiscount(offer: Offer, frameTotal: Paise, orderTotal: Paise): Paise {
  if (orderTotal < offer.minOrder) return 0;
  if (offer.percentOff) {
    const base = offer.appliesTo === "frame" ? frameTotal : orderTotal;
    return Math.floor((base * offer.percentOff) / 100);
  }
  return Math.min(offer.flatOff ?? 0, orderTotal);
}

/** The offer that saves the most, or null. */
export function bestOffer(cat: Catalog, frameTotal: Paise, orderTotal: Paise): { offer: Offer; discount: Paise } | null {
  let best: { offer: Offer; discount: Paise } | null = null;
  for (const offer of cat.offers) {
    const discount = offerDiscount(offer, frameTotal, orderTotal);
    if (discount > 0 && (!best || discount > best.discount)) best = { offer, discount };
  }
  return best;
}
