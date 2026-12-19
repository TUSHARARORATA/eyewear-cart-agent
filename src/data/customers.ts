import { existsSync } from "node:fs";
import { join } from "node:path";
import { Rx, SizeBand, SIZE_BANDS } from "../types.js";
import { DATA_DIR, SHARED_CSV, normColor, readCsv } from "./catalog.js";

/** What we remember about a returning shopper, from their own past orders. */
export interface Customer {
  id: string;
  name: string;
  purchases: { date: string; productId: string; shape: string; color: string; size: SizeBand | null }[];
  /** Prescription on the most recent order, with its date. */
  lastRx: { rx: Rx; date: string } | null;
  usualSize: SizeBand | null;
}

let cached: Map<string, Customer> | null = null;

const n = (s: string) => (s === "" || s == null ? null : Number(s));

export function customersFrom(rows: Record<string, string>[]): Map<string, Customer> {
  const out = new Map<string, Customer>();
  for (const r of rows) {
    if (!r.customer_id) continue;
    const c = out.get(r.customer_id) ?? { id: r.customer_id, name: r.customer_name, purchases: [], lastRx: null, usualSize: null };
    const size = (SIZE_BANDS as string[]).includes(r.frame_size) ? (r.frame_size as SizeBand) : null;
    c.purchases.push({ date: r.purchase_date, productId: r.product_id, shape: r.frame_shape, color: normColor(r.frame_color), size });
    const rx: Rx = {
      sphRight: n(r.sph_right) ?? 0, cylRight: n(r.cyl_right) ?? 0, axisRight: n(r.axis_right),
      sphLeft: n(r.sph_left) ?? 0, cylLeft: n(r.cyl_left) ?? 0, axisLeft: n(r.axis_left), pdMm: n(r.pd_mm),
    };
    if (!c.lastRx || r.purchase_date > c.lastRx.date) c.lastRx = { rx, date: r.purchase_date };
    out.set(c.id, c);
  }
  for (const c of out.values()) {
    const counts = new Map<SizeBand, number>();
    for (const p of c.purchases) if (p.size) counts.set(p.size, (counts.get(p.size) ?? 0) + 1);
    c.usualSize = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  }
  return out;
}

export function loadCustomers(): Map<string, Customer> {
  if (cached) return cached;
  const f = join(DATA_DIR, SHARED_CSV);
  cached = existsSync(f) ? customersFrom(readCsv(f)) : new Map();
  return cached;
}

/** "same power as last time", "pichhli baar wala number", "same as before" */
export const SAME_AS_LAST = /\b(same|wahi|wohi|pichhli|pichli|purana|last time|as before|previous)\b.{0,30}\b(power|number|numbr|prescription|rx|glasses|lens|chashma|baar|time|before)\b/i;
