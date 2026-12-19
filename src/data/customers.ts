import { existsSync } from "node:fs";
import { join } from "node:path";
import { Face, Product, Rx, SizeBand, SIZE_BANDS } from "../types.js";
import { DATA_DIR, SHARED_CSV, normColor, readCsv } from "./catalog.js";

/** What we remember about a returning shopper, from their own past orders. */
export interface Customer {
  id: string;
  name: string;
  purchases: { date: string; productId: string; shape: string; color: string; size: SizeBand | null }[];
  /** Prescription on the most recent order, with its date. */
  lastRx: { rx: Rx; date: string } | null;
  usualSize: SizeBand | null;
  face?: Face;
  city?: string;
}

/** Track 02 shoppers (face scan, fit window, Rx) with their orders, from scripts/prep_track2.py. */
export function customersFromTrack2(shoppers: Record<string, string>[], orders: Record<string, string>[], byId: Map<string, Product>): Map<string, Customer> {
  const out = new Map<string, Customer>();
  for (const s of shoppers) {
    const g = s.gender === "male" || s.gender === "female" ? s.gender : null;
    out.set(s.shopper_id, {
      id: s.shopper_id, name: s.name, purchases: [], usualSize: null, city: s.city,
      face: {
        shape: s.face_shape, skinTone: s.skin_tone || null, gender: g, widthMm: n(s.face_width_mm),
        fitMinMm: n(s.fit_frame_width_min_mm), fitMaxMm: n(s.fit_frame_width_max_mm), from: "face scan",
      },
      lastRx: {
        rx: {
          sphRight: n(s.sph_right) ?? 0, cylRight: n(s.cyl_right) ?? 0, axisRight: n(s.cyl_right) ? n(s.axis_right) : null,
          sphLeft: n(s.sph_left) ?? 0, cylLeft: n(s.cyl_left) ?? 0, axisLeft: n(s.cyl_left) ? n(s.axis_left) : null, pdMm: n(s.pd_mm),
        },
        date: s.face_scan_date,
      },
    });
  }
  for (const o of orders) {
    const c = out.get(o.shopper_id);
    const p = byId.get(o.product_id);
    if (!c || !p) continue;
    c.purchases.push({ date: o.date, productId: p.id, shape: p.shape, color: p.color, size: p.size });
    if (c.lastRx && o.date > c.lastRx.date) c.lastRx.date = o.date;
  }
  return out;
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

export function loadCustomers(byId?: Map<string, Product>): Map<string, Customer> {
  if (cached) return cached;
  const t2 = join(DATA_DIR, "track2");
  if (byId && existsSync(join(t2, "shoppers.csv"))) {
    return (cached = customersFromTrack2(readCsv(join(t2, "shoppers.csv")), readCsv(join(t2, "orders.csv")), byId));
  }
  const f = join(DATA_DIR, SHARED_CSV);
  cached = existsSync(f) ? customersFrom(readCsv(f)) : new Map();
  return cached;
}

/** "same power as last time", "pichhli baar wala number", "same as before" */
export const SAME_AS_LAST = /\b(same|wahi|wohi|pichhli|pichli|purana|last time|as before|previous)\b.{0,30}\b(power|number|numbr|prescription|rx|glasses|lens|chashma|baar|time|before)\b/i;
