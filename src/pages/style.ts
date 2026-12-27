import type { Face, Product } from "../types.js";
import type { StyleFit } from "../style/style.js";

/**
 * The full app ranks styles by private order and return data, which must not be published. This copy
 * uses the usual optician's rule of thumb instead: pick frames that contrast with the face's lines.
 * It is written by hand, claims no statistics, and only ranks; it never overrides a check.
 */
const SUITS: Record<string, string[]> = {
  round: ["rectangle", "square", "geometric", "clubmaster"],
  square: ["round", "oval", "aviator"],
  heart: ["oval", "round", "cat eye", "aviator"],
  oblong: ["square", "aviator", "clubmaster"],
  oval: ["rectangle", "square", "cat eye", "aviator", "geometric"],
};
/** Shapes that repeat the face's own lines. */
const REPEATS: Record<string, string[]> = { round: ["round", "oval"], square: ["square", "rectangle"], heart: [], oblong: ["rectangle"], oval: [] };

export const STYLE_WEIGHTS = { basis: "hand-written styling rule of thumb", suits: 1, neutral: 0.5, repeatsFaceShape: 0.2 };

export function styleFit(face: Face | undefined, p: Product): StyleFit {
  if (!face) return { score: 0.5, lift: null, why: "", rare: false };
  const f = face.shape.toLowerCase(), s = p.shape.toLowerCase();
  if (SUITS[f]?.includes(s)) return { score: 1, lift: 1, why: `${s} frames are a common styling pick for ${/^o/.test(f) ? "an" : "a"} ${f} face`, rare: false };
  if (REPEATS[f]?.includes(s)) return { score: 0.2, lift: 1, why: `${s} frames repeat the lines of ${/^o/.test(f) ? "an" : "a"} ${f} face`, rare: true };
  return { score: 0.5, lift: 1, why: "", rare: false };
}
export const bestShapes = (face: Face): string[] => (SUITS[face.shape.toLowerCase()] ?? []).slice(0, 3);
