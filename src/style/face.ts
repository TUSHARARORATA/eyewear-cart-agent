import { Face } from "../types.js";

export const FACE_SHAPES = ["Square", "Round", "Heart", "Oblong", "Oval"];
export const SKIN_TONES = ["Wheatish Fair", "Wheatish", "Wheatish Brown", "Brown", "Dark Brown", "Very Dark"];
/** Lenskart's fit window: a frame fits when its width is within this many mm of the face's width. */
export const FIT_MM = 5;
const WIDTH_MM = { min: 115, max: 165 };

/**
 * A face sent by the browser (camera or the shopper's own answer). Untrusted: anything outside
 * the known values is dropped, so a bad reading can only make the stylist say less, never break a rule.
 */
export function faceFromInput(x: unknown): Face | undefined {
  if (!x || typeof x !== "object") return undefined;
  const o = x as Record<string, unknown>;
  const shape = FACE_SHAPES.find((s) => s.toLowerCase() === String(o.shape ?? "").toLowerCase());
  if (!shape) return undefined;
  const skinTone = SKIN_TONES.find((s) => s.toLowerCase() === String(o.skinTone ?? "").toLowerCase()) ?? null;
  const gender = o.gender === "male" || o.gender === "female" ? o.gender : null;
  const w = Number(o.widthMm);
  const widthMm = Number.isFinite(w) && w >= WIDTH_MM.min && w <= WIDTH_MM.max ? Math.round(w * 10) / 10 : null;
  return {
    shape, skinTone, gender, widthMm,
    fitMinMm: widthMm != null ? Math.round((widthMm - FIT_MM) * 10) / 10 : null,
    fitMaxMm: widthMm != null ? Math.round((widthMm + FIT_MM) * 10) / 10 : null,
    from: o.from === "told us" ? "told us" : "camera",
  };
}
