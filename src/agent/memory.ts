import { Intent } from "../types.js";
import { parseIntent } from "../intent/parse.js";
import { Customer, SAME_AS_LAST } from "../data/customers.js";

/**
 * Fill gaps from the shopper's own history, and say so. Typed facts always win over memory.
 * Never reuse budget or deadline. Reuse the profile city only if no destination was requested.
 */
export function recall(intent: Intent, c: Customer | undefined, message: string, today: string): { intent: Intent; notes: string[] } {
  if (!c) return { intent, notes: [] };
  const notes: string[] = [];
  let next = intent;
  if (!next.city && !next.cityAsked && c.city?.trim()) {
    // Canonicalize aliases using the same parser as a typed request.
    const city = parseIntent(c.city.trim(), today).city;
    if (city) {
      next = { ...next, city };
      notes.push(`delivery city from your profile: ${city}`);
    }
  }
  if (!next.rx && c.lastRx && SAME_AS_LAST.test(message)) {
    next = { ...next, rx: c.lastRx.rx, rxFrom: c.lastRx.date, needsPowerLens: true };
    notes.push(`prescription from your order on ${c.lastRx.date}`);
  }
  if (!next.face && c.face) {
    next = { ...next, face: c.face };
    notes.push(`your face scan (${c.face.shape.toLowerCase()} face${c.face.fitMinMm != null ? `, frames ${c.face.fitMinMm}-${c.face.fitMaxMm} mm fit` : ""})`);
  }
  if (!next.size && c.usualSize && next.face?.fitMinMm == null) {
    next = { ...next, size: c.usualSize };
    notes.push(`size ${c.usualSize}, the size you usually buy`);
  }
  return { intent: next, notes };
}
