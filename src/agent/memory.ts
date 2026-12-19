import { Intent } from "../types.js";
import { Customer, SAME_AS_LAST } from "../data/customers.js";

/**
 * Fill gaps from the shopper's own history, and say so. Typed facts always win over memory.
 * Memory never fills budget, city or deadline: those change every order.
 */
export function recall(intent: Intent, c: Customer | undefined, message: string): { intent: Intent; notes: string[] } {
  if (!c) return { intent, notes: [] };
  const notes: string[] = [];
  let next = intent;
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
