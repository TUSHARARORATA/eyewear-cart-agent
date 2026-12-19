import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Face, Product } from "../types.js";
import { DATA_DIR } from "../data/catalog.js";
import { COLORS } from "../intent/parse.js";

/**
 * The stylist's evidence, counted from Track 02 events by scripts/prep_track2.py: for each face
 * shape (per gender) and skin tone, which frame shapes, rims and colours people ordered, and how
 * many came back as "didn't suit me". lift 2 = this face orders it twice as often as everyone.
 */
type Cell = { orders: number; didntSuit: number; lift: number; suitRate: number };
export interface StyleEvidence {
  source: string;
  shapeByFace: Record<string, Record<string, Cell>>;
  rimByFace: Record<string, Record<string, Cell>>;
  colorBySkin: Record<string, Record<string, Cell>>;
}

/** How much each part of the style score counts. Shape is what the data shows matters most. */
export const STYLE_WEIGHTS = { shape: 0.7, rim: 0.15, color: 0.15 };
/** Below this lift a shape is "rare for your face" and the stylist says so. */
export const RARE_LIFT = 0.6;

let cached: StyleEvidence | null | undefined;

export function loadStyle(): StyleEvidence | null {
  if (cached !== undefined) return cached;
  const f = join(DATA_DIR, "track2", "style.json");
  cached = existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as StyleEvidence) : null;
  return cached;
}

export function setStyle(s: StyleEvidence | null): void {
  cached = s;
}

export function colorFamily(color: string): string | null {
  let best: { fam: string; at: number } | null = null;
  for (const fam of Object.keys(COLORS)) {
    const at = color.indexOf(fam);
    if (at >= 0 && (!best || at < best.at || (at === best.at && fam.length > best.fam.length))) best = { fam, at };
  }
  return best?.fam ?? null;
}

function cell(table: Record<string, Record<string, Cell>>, face: Face, value: string): Cell | null {
  const genders = face.gender ? [face.gender] : ["male", "female"];
  const cells = genders.map((g) => table[`${g}|${face.shape}`]?.[value]).filter(Boolean) as Cell[];
  if (!cells.length) return null;
  const orders = cells.reduce((s, c) => s + c.orders, 0);
  return {
    orders,
    didntSuit: cells.reduce((s, c) => s + c.didntSuit, 0),
    lift: cells.reduce((s, c) => s + c.lift * c.orders, 0) / orders,
    suitRate: cells.reduce((s, c) => s + c.suitRate * c.orders, 0) / orders,
  };
}

export interface StyleFit {
  /** 0..1, higher suits better. 0.5 when there is no evidence either way. */
  score: number;
  lift: number | null;
  why: string;
  rare: boolean;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const who = (f: Face) => (f.gender === "male" ? "men" : f.gender === "female" ? "women" : "people");

export function styleFit(face: Face | undefined, p: Product, ev: StyleEvidence | null = loadStyle()): StyleFit {
  if (!face || !ev) return { score: 0.5, lift: null, why: "", rare: false };
  const shape = cell(ev.shapeByFace, face, p.shape);
  const rim = cell(ev.rimByFace, face, p.frameType);
  const fam = colorFamily(p.color);
  const color = face.skinTone && fam ? ev.colorBySkin[face.skinTone]?.[fam] ?? null : null;
  const norm = (c: Cell | null) => (c ? Math.min(c.lift, 3) / 3 : 1 / 3);
  const score = STYLE_WEIGHTS.shape * norm(shape) * (shape?.suitRate ?? 1)
    + STYLE_WEIGHTS.rim * norm(rim) + STYLE_WEIGHTS.color * norm(color);
  const lift = shape?.lift ?? null;
  const shapeName = p.shape.toLowerCase();
  let why = "";
  if (shape && shape.lift >= 1.2) {
    why = `suits your ${face.shape.toLowerCase()} face: ${who(face)} with ${face.shape.toLowerCase()} faces pick ${shapeName} frames ${shape.lift.toFixed(1)}x more than average and keep ${pct(shape.suitRate)}`;
  } else if (shape && shape.lift < RARE_LIFT) {
    why = `${shapeName} frames are rare on ${face.shape.toLowerCase()} faces (${shape.lift.toFixed(1)}x average)`;
  } else if (shape) {
    why = `${shapeName} frames are a safe choice for a ${face.shape.toLowerCase()} face (kept ${pct(shape.suitRate)} of the time)`;
  }
  if (color && color.lift >= 1.1 && face.skinTone) why += `${why ? "; " : ""}${fam} is popular with ${face.skinTone.toLowerCase()} skin`;
  return { score: Math.round(score * 1000) / 1000, lift, why, rare: !!shape && shape.lift < RARE_LIFT };
}

/** The frame shapes this face suits best, most-picked first. */
export function bestShapes(face: Face, ev: StyleEvidence | null = loadStyle(), n = 3): string[] {
  if (!ev) return [];
  const shapes = new Set(Object.values(ev.shapeByFace).flatMap((t) => Object.keys(t)));
  return [...shapes].map((s) => ({ s, c: cell(ev.shapeByFace, face, s) }))
    .filter((x) => x.c && x.c.lift >= 1)
    .sort((a, b) => b.c!.lift - a.c!.lift).slice(0, n).map((x) => x.s.toLowerCase());
}
