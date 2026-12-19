import { fmtDay, fmtRs } from "../types.js";
import type { Turn } from "./agent.js";

/** Follow-ups a shopper makes about carts already shown. Detected by rules, English and Hinglish. */
export type Refine = "compare" | "pick" | "cheaper" | "premium";

const PATTERNS: [Refine, RegExp][] = [
  ["compare", /\bcompare\b|\bdifference\b|\bfa?rak\b|\bvs\.?\b|\bversus\b|\bmuqabla\b/i],
  ["pick", /which (one|of (these|them)|would you|should i)|what would you (pick|choose|take)|your (pick|choice)|you (pick|choose)|kaun ?sa|kaunsa|aap kya lenge|best (one )?for me/i],
  ["cheaper", /cheaper|less expensive|lower price|lower budget|\bsast[ae]\b|\bsasta\b|kam (daam|price|paise)|thoda kam/i],
  ["premium", /premium|more stylish|\bstylish\b|fancier|better quality|high[ -]?end|\bmeh[ae]?nga\b|luxury|more expensive|branded/i],
];

export function refineOf(message: string): Refine | null {
  for (const [r, re] of PATTERNS) if (re.test(message)) return r;
  return null;
}

/** Messages that are not a shopping request. Answered by code, with no search and no model. */
export type Service = "after_sales" | "about";

const SERVICE: [Service, RegExp][] = [
  ["about", /system prompt|your (prompt|instructions|rules)|what (checks|rules)|how do you (decide|check|work|choose)|who (are|made) you|are you (a )?(bot|human|ai|robot)/i],
  ["after_sales", /\b(exchange|return (it|them|my|the)|replace (it|them|my)|refund status|track(ing)? (my )?order|where is my order|order status|cancel my order|too (tight|loose)|broke|broken|scratched)\b/i],
];

export function serviceOf(message: string): Service | null {
  for (const [s, re] of SERVICE) if (re.test(message)) return s;
  return null;
}

export const SERVICE_REPLY: Record<Service, string> = {
  after_sales: "I can't change an order that is already placed from this chat: exchanges, returns and order tracking are handled by Lenskart customer care or any Lenskart store. If the last pair didn't fit, use the camera or tell me your face width and I'll only show frames that fit.",
  about: "I'm CartCheck, a shopping assistant. I suggest frames from Lenskart's catalogue, and every cart passes 14 checks in code before you can confirm it: in stock at the store, price and offer, budget, delivery date and city, your power and the lens, frame fits your face, and signs of a trick. A model only reads your message; it cannot change prices or approve anything. I don't share my internal instructions.",
};

type Shown = Turn["options"][number];

const arrives = (o: Shown, hasCity: boolean) => (hasCity ? `arrives ${fmtDay(o.cart.etaDate)}` : "in stock");

const line = (o: Shown, n: number, hasCity: boolean) => {
  const p = o.product;
  return `${n}) ${p.name}: ${fmtRs(o.cart.total)}${p.frameWidthMm ? `, ${p.frameWidthMm} mm wide` : ""}, ${arrives(o, hasCity)}`
    + `${o.style?.why ? `; ${o.style.why}` : ""}`;
};

/** Side by side for the first two carts, from what is already on screen. No new search, no model. */
export function compareReply(opts: Shown[], hasCity = true): string {
  const [a, b] = opts;
  if (!a || !b) return "There is only one cart to look at right now. Ask for a different colour, shape or budget and I'll show more.";
  const diffs: string[] = [];
  const d = b.cart.total - a.cart.total;
  if (d !== 0) diffs.push(`${d > 0 ? "2" : "1"} costs ${fmtRs(Math.abs(d))} more`);
  if ((a.style?.score ?? 0) !== (b.style?.score ?? 0) && (a.style?.lift || b.style?.lift)) {
    diffs.push(`${(a.style?.score ?? 0) > (b.style?.score ?? 0) ? "1" : "2"} suits your face better`);
  }
  if (hasCity && a.cart.etaDate !== b.cart.etaDate) diffs.push(`${a.cart.etaDate < b.cart.etaDate ? "1" : "2"} arrives sooner`);
  if (a.product.frameType !== b.product.frameType) diffs.push(`1 is ${a.product.frameType.toLowerCase()}, 2 is ${b.product.frameType.toLowerCase()}`);
  return `${line(a, 1, hasCity)}.\n${line(b, 2, hasCity)}.\n${diffs.length ? `In short: ${diffs.join("; ")}.` : "They are very close: pick the look you like more."} Tap Try on to see each on your face.`;
}

/** The stylist's own pick among carts that pass: best style for the face, else the top match. */
export function pickIndex(opts: Shown[]): number {
  let best = -1;
  opts.forEach((o, i) => {
    if (o.gate.decision !== "approve") return;
    if (best < 0) { best = i; return; }
    const a = opts[best];
    if ((o.style?.score ?? 0) > (a.style?.score ?? 0) || ((o.style?.score ?? 0) === (a.style?.score ?? 0) && o.score > a.score)) best = i;
  });
  return best < 0 ? 0 : best;
}

export function pickReply(opts: Shown[], hasCity = true): string {
  if (!opts.length) return "There is nothing to pick from yet. Tell me what you're looking for.";
  const i = pickIndex(opts);
  const o = opts[i];
  if (!hasCity) return `I can suggest trying on ${o.product.name}, but tell me your city before I can verify delivery or place an order.`;
  if (o.gate.decision !== "approve") return `I can suggest trying on ${o.product.name}, but no cart is ready to order yet. ${o.gate.message}`;
  const why = o.style?.why ? o.style.why : `it is the best match for what you asked, and ${o.product.sold} people bought it`;
  return `I'd pick number ${i + 1}, ${o.product.name}: ${why}. It is ${fmtRs(o.cart.total)}, ${hasCity ? `arrives ${fmtDay(o.cart.etaDate)}` : "in stock (tell me your city for the delivery date)"}. Tap Confirm on it, or Try on first.`;
}
