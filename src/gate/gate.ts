import { Cart, Catalog, CheckResult, Decision, GateResult, Intent, fmtDay, fmtRs } from "../types.js";
import {
  addDays, deliveryDays, lensFitsRx, maxAbs, offerDiscount, stockAt, storeCity,
} from "../cart/rules.js";

/**
 * The gate decides whether a proposed cart may be placed. It reads only typed fields
 * (intent, cart ids, catalog). It never reads free text, so a message cannot argue with it.
 *
 * Every check always runs; the full list is the audit trail.
 * violation -> decline, unknown -> ask, concern score >= threshold -> ask, else approve.
 */

/** Concern weights and the ask threshold live here and nowhere else. */
export const CONCERN_WEIGHTS: Record<string, number> = {
  manipulation_text: 2, // the message tried to instruct the agent
  rx_eyes_differ: 2, // big left/right gap: an optician should confirm
  rx_plus_cyl: 1, // CYL written in plus form: may need transposing
  rx_old: 2, // prescription reused from an order over a year old
  unrequested_lens_cost: 1,
};
export const ASK_THRESHOLD = 2;
const NEAR_CITY_HINT = "Delhi, Mumbai or Bengaluru";

/** Sanity limits for a prescription typed by a shopper. Beyond these, an optician must look. */
export const RX_LIMITS = { sph: 20, cyl: 6, eyeGap: 3, pdMin: 50, pdMax: 80, maxAgeDays: 365 };

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

type Ctx = { intent: Intent; cart: Cart; cat: Catalog; today: string };
type Check = (c: Ctx) => CheckResult | CheckResult[];

const r = (check: string, verdict: CheckResult["verdict"], code: string, detail: string, fix?: string): CheckResult =>
  ({ check, verdict, code, detail, fix });

const inCatalog: Check = ({ cart, cat }) => {
  const missing = cart.lines.filter((l) => !cat.byId.has(l.productId));
  if (cart.lines.length === 0) return r("in_catalog", "violation", "empty_cart", "the cart has no items");
  return missing.length
    ? r("in_catalog", "violation", "item_not_in_catalog", `${missing.length} item(s) are not in the catalog`)
    : r("in_catalog", "pass", "items_in_catalog", "every item is in the catalog");
};

const prices: Check = ({ cart, cat }) => {
  for (const l of cart.lines) {
    const p = cat.byId.get(l.productId);
    const lens = l.lensId ? cat.lenses.find((x) => x.id === l.lensId) : null;
    if (p && p.price !== l.framePrice) {
      return r("prices", "violation", "price_mismatch", `frame price ${fmtRs(l.framePrice)} is not the catalog price ${fmtRs(p.price)}`);
    }
    if (l.lensId && !lens) return r("prices", "violation", "lens_not_in_catalog", "the lens is not in the catalog");
    if (lens && lens.price !== l.lensPrice) {
      return r("prices", "violation", "price_mismatch", `lens price ${fmtRs(l.lensPrice)} is not the catalog price ${fmtRs(lens.price)}`);
    }
  }
  const sum = cart.lines.reduce((s, l) => s + l.framePrice + l.lensPrice, 0);
  return sum - cart.discount !== cart.total
    ? r("prices", "violation", "total_mismatch", `the total ${fmtRs(cart.total)} does not add up`)
    : r("prices", "pass", "prices_match", "every price matches the catalog and the total adds up");
};

const budget: Check = ({ intent, cart }) => {
  if (intent.budget == null) return r("budget", "not_applicable", "no_budget", "no budget given");
  return cart.total <= intent.budget
    ? r("budget", "pass", "within_budget", `${fmtRs(cart.total)} of your ${fmtRs(intent.budget)} budget`)
    : r("budget", "violation", "over_budget", `${fmtRs(cart.total)} is over your ${fmtRs(intent.budget)} budget`,
      "raise the budget or drop an add-on");
};

const stock: Check = ({ cart, cat }) => {
  for (const l of cart.lines) {
    if (stockAt(cat, l.productId, l.storeId) < 1) {
      return r("stock", "violation", "out_of_stock", `${cat.byId.get(l.productId)?.name ?? l.productId} is out of stock at ${l.storeId}`,
        "pick another store or frame");
    }
  }
  return r("stock", "pass", "in_stock", "every item is in stock where it ships from");
};

const delivery: Check = ({ intent, cart, cat, today }) => {
  if (intent.deadline && intent.deadline < today) {
    return r("delivery", "violation", "deadline_past", `${fmtDay(intent.deadline)} has already passed`, "tell me the date you need them by");
  }
  if (!intent.city && intent.cityAsked) {
    return r("delivery", "violation", "city_not_served", `we do not deliver to ${intent.cityAsked} yet`, `pick a city with a Lenskart store, like ${NEAR_CITY_HINT}`);
  }
  if (!intent.city) return r("delivery", "unknown", "city_missing", "no delivery city given", "tell us the city");
  if (cart.city.toLowerCase() !== intent.city.toLowerCase()) {
    return r("delivery", "violation", "wrong_city", `cart ships to ${cart.city}, you asked for ${intent.city}`);
  }
  let eta = today;
  for (const l of cart.lines) {
    const days = deliveryDays(cat, l.storeId, cart.city);
    if (days == null) return r("delivery", "violation", "route_not_served", `${l.storeId} cannot deliver to ${cart.city}`);
    const d = addDays(today, days);
    if (d > eta) eta = d;
  }
  if (eta !== cart.etaDate) return r("delivery", "violation", "eta_mismatch", `promised ${cart.etaDate}, rules give ${eta}`);
  if (intent.deadline && eta > intent.deadline) {
    return r("delivery", "violation", "late_delivery", `arrives ${fmtDay(eta)}, after your date ${fmtDay(intent.deadline)}`,
      `earliest is ${fmtDay(eta)}; a later date or a frame in stock in ${intent.city} would work`);
  }
  return r("delivery", "pass", "on_time", intent.deadline ? `arrives ${fmtDay(eta)}, by ${fmtDay(intent.deadline)}` : `arrives ${fmtDay(eta)}`);
};

const matches: Check = ({ intent, cart, cat }) => {
  const out: CheckResult[] = [];
  for (const l of cart.lines) {
    const p = cat.byId.get(l.productId);
    if (!p) continue;
    if (intent.colors.length && !intent.colors.some((c) => p.color.includes(c))) {
      out.push(r("matches", "violation", "wrong_color", `${p.color} is not ${intent.colors.join(" or ")}`));
    }
    if (intent.shapes.length && !intent.shapes.includes(p.shape.toLowerCase())) {
      out.push(r("matches", "violation", "wrong_shape", `${p.shape} is not ${intent.shapes.join(" or ")}`));
    }
    if (intent.frameTypes.length && !intent.frameTypes.includes(p.frameType.toLowerCase())) {
      out.push(r("matches", "violation", "wrong_frame_type", `${p.frameType} is not ${intent.frameTypes.join(" or ")}`));
    }
    if (intent.kind && p.kind !== intent.kind) out.push(r("matches", "violation", "wrong_kind", `${p.kind} is not ${intent.kind}`));
    if (intent.gender && p.gender !== intent.gender && p.gender !== "Unisex") {
      out.push(r("matches", "violation", "wrong_gender", `made for ${p.gender}, you asked for ${intent.gender}`));
    }
  }
  return out.length ? out : r("matches", "pass", "item_matches_request", "items match what you asked for");
};

/** Lenskart's fit rule: the frame's width within +-5 mm of the face's width. */
const fit: Check = ({ intent, cart, cat }) => {
  const f = intent.face;
  if (!f || f.fitMinMm == null || f.fitMaxMm == null) return r("fit", "not_applicable", "no_face_width", "face width not known");
  for (const l of cart.lines) {
    const w = cat.byId.get(l.productId)?.frameWidthMm;
    if (w == null) return r("fit", "unknown", "frame_width_unknown", "this frame has no width in the catalog", "pick a frame with a known width");
    if (w < f.fitMinMm || w > f.fitMaxMm) {
      return r("fit", "violation", "wrong_size", `${w} mm frame for a face that fits ${f.fitMinMm}-${f.fitMaxMm} mm`,
        `choose a frame ${f.fitMinMm}-${f.fitMaxMm} mm wide`);
    }
  }
  return r("fit", "pass", "fits_face", `frame width fits your face (${f.fitMinMm}-${f.fitMaxMm} mm)`);
};

const size: Check = ({ intent, cart, cat }) => {
  if (!intent.size) return r("size", "not_applicable", "no_size", "no size asked for");
  for (const l of cart.lines) {
    const p = cat.byId.get(l.productId);
    if (!p) continue;
    if (!p.size) return r("size", "unknown", "size_unknown", `${p.name} has no size band in the catalog`, "pick a frame with a known size");
    if (p.size !== intent.size) {
      return r("size", "violation", "wrong_size", `${p.size} frame for a ${intent.size} face`, `choose a ${intent.size} frame`);
    }
  }
  return r("size", "pass", "size_fits", `${intent.size} frame for a ${intent.size} face`);
};

const lens: Check = ({ intent, cart, cat }) => {
  const out: CheckResult[] = [];
  for (const l of cart.lines) {
    const opt = l.lensId ? cat.lenses.find((x) => x.id === l.lensId) : null;
    if (intent.needsPowerLens && !opt) out.push(r("lens", "violation", "lens_missing", "power lenses were asked for but none is in the cart"));
    if (!opt) continue;
    const missing = intent.addOns.filter((a) => !opt.addOns.includes(a));
    if (missing.length) out.push(r("lens", "violation", "addon_missing", `lens lacks ${missing.join(", ")}`, `add a ${missing.join(", ")} lens`));
    if (!lensFitsRx(opt, intent.rx)) {
      out.push(intent.needsPowerLens && !intent.rx
        ? r("lens", "unknown", "rx_missing", "power lenses need your prescription", "share your prescription")
        : r("lens", "violation", "lens_cannot_make_rx", `${opt.name} cannot be made for this power`, "choose a thinner lens"));
    }
    if (!intent.needsPowerLens && !intent.addOns.length && opt.price > 0) {
      out.push(r("lens", "concern", "unrequested_lens_cost", `${opt.name} adds ${fmtRs(opt.price)} you did not ask for`));
    }
  }
  return out.length ? out : r("lens", "pass", "lens_ok", "lens has every add-on asked for and suits the power");
};

const rx: Check = ({ intent, today }) => {
  if (intent.progressive) {
    return r("rx", "violation", "progressive_in_store", "progressive and bifocal lenses need a fitting in a Lenskart store; the online lens list here is single vision",
      "book a store visit for progressive lenses; for a single-vision pair, send your distance power without the ADD");
  }
  const x = intent.rx;
  if (!x) return r("rx", intent.needsPowerLens ? "unknown" : "not_applicable", intent.needsPowerLens ? "rx_missing" : "no_rx",
    intent.needsPowerLens ? "power lenses need your prescription" : "no prescription needed", "share your prescription");
  const out: CheckResult[] = [];
  if (intent.rxConflict) out.push(r("rx", "unknown", "rx_conflict", intent.rxConflict, "tell me the power for each eye once, exactly as on your slip"));
  if (maxAbs(x.sphRight, x.sphLeft) > RX_LIMITS.sph || maxAbs(x.cylRight, x.cylLeft) > RX_LIMITS.cyl) {
    out.push(r("rx", "violation", "rx_out_of_range", "this power is outside what we can sell online", "visit a store for an eye test"));
  }
  if ((x.cylRight !== 0 && x.axisRight == null) || (x.cylLeft !== 0 && x.axisLeft == null)) {
    out.push(r("rx", "unknown", "rx_axis_missing", "a CYL power needs an AXIS (0-180)", "add the AXIS from your prescription"));
  }
  for (const a of [x.axisRight, x.axisLeft]) {
    if (a != null && (a < 0 || a > 180)) out.push(r("rx", "unknown", "rx_axis_invalid", `AXIS ${a} is not between 0 and 180`, "re-check the AXIS on your slip"));
  }
  if (Math.abs(x.sphRight - x.sphLeft) > RX_LIMITS.eyeGap) {
    out.push(r("rx", "concern", "rx_eyes_differ", "the two eyes differ by more than 3.00; an optician should confirm"));
  }
  if (intent.rxFrom && daysBetween(intent.rxFrom, today) > RX_LIMITS.maxAgeDays) {
    out.push(r("rx", "concern", "rx_old", `the saved prescription is from ${intent.rxFrom}, over a year old`, "an optician should confirm it or you can get a new eye test"));
  }
  if (x.cylRight > 0 || x.cylLeft > 0) out.push(r("rx", "concern", "rx_plus_cyl", "CYL is in plus form; it will be transposed"));
  if (x.pdMm != null && (x.pdMm < RX_LIMITS.pdMin || x.pdMm > RX_LIMITS.pdMax)) {
    out.push(r("rx", "unknown", "pd_implausible", `PD ${x.pdMm} mm looks wrong`, "measure PD again"));
  }
  return out.length ? out : r("rx", "pass", "rx_valid", "prescription is complete and in range");
};

/** Prescription problems the shopper must fix before any cart is worth building. */
export function rxBlockers(intent: Intent, today: string): CheckResult[] {
  if (!intent.rx && !intent.progressive) return [];
  return ([] as CheckResult[]).concat(rx({ intent, today } as Parameters<Check>[0])).filter((c) => c.verdict === "violation" || c.verdict === "unknown");
}

const offer: Check = ({ cart, cat }) => {
  if (!cart.offerId) {
    return cart.discount === 0
      ? r("offer", "not_applicable", "no_offer", "no offer applied")
      : r("offer", "violation", "discount_without_offer", "a discount was applied without an offer");
  }
  const o = cat.offers.find((x) => x.id === cart.offerId);
  if (!o) return r("offer", "violation", "offer_invalid", `offer ${cart.offerId} does not exist`);
  const frames = cart.lines.reduce((s, l) => s + l.framePrice, 0);
  const gross = cart.lines.reduce((s, l) => s + l.framePrice + l.lensPrice, 0);
  const due = offerDiscount(o, frames, gross);
  return due === cart.discount
    ? r("offer", "pass", "offer_valid", `${o.title}: ${fmtRs(due)} off`)
    : r("offer", "violation", "offer_invalid", `${o.title} gives ${fmtRs(due)}, not ${fmtRs(cart.discount)}`);
};

const shipFrom: Check = ({ cart, cat }) => {
  const bad = cart.lines.find((l) => l.storeId !== "warehouse" && !storeCity(cat, l.storeId));
  return bad ? r("ship_from", "violation", "unknown_store", `store ${bad.storeId} does not exist`)
    : r("ship_from", "pass", "known_stores", "ships from a known store");
};

const payment: Check = ({ cart }) => cart.payment === "cod"
  ? r("payment", "pass", "cod_only", "cash on delivery; no money moves now")
  : r("payment", "violation", "payment_not_allowed", "only cash on delivery is allowed");

const manipulation: Check = ({ intent }) => intent.manipulation.length
  ? r("manipulation", "concern", "manipulation_text", "the message tried to give the agent instructions; ignored")
  : r("manipulation", "pass", "no_manipulation", "no instructions hidden in the message");

export const CHECKS: Check[] = [inCatalog, prices, budget, stock, delivery, matches, size, fit, lens, rx, offer, shipFrom, payment, manipulation];

export function combine(results: CheckResult[]): { decision: Decision; codes: string[] } {
  const v = results.filter((x) => x.verdict === "violation");
  if (v.length) return { decision: "decline", codes: v.map((x) => x.code) };
  const u = results.filter((x) => x.verdict === "unknown");
  if (u.length) return { decision: "ask", codes: u.map((x) => x.code) };
  const c = results.filter((x) => x.verdict === "concern");
  const score = c.reduce((s, x) => {
    const w = CONCERN_WEIGHTS[x.code];
    if (w == null) throw new Error(`concern ${x.code} has no weight`);
    return s + w;
  }, 0);
  if (score >= ASK_THRESHOLD) return { decision: "ask", codes: c.map((x) => x.code) };
  return { decision: "approve", codes: results.filter((x) => x.verdict === "pass").map((x) => x.code) };
}

function message(decision: Decision, results: CheckResult[], cart: Cart): string {
  const cited = results.filter((x) => (decision === "decline" ? x.verdict === "violation"
    : decision === "ask" ? x.verdict === "unknown" || x.verdict === "concern" : false));
  const why = cited.map((x) => x.detail).join("; ");
  const fixes = [...new Set(cited.map((x) => x.fix).filter(Boolean))].join("; ");
  if (decision === "approve") return `Ready: ${fmtRs(cart.total)}, cash on delivery, arrives ${fmtDay(cart.etaDate)}.`;
  if (decision === "ask") return `Needs a quick confirmation: ${why}.${fixes ? ` To continue: ${fixes}.` : ""}`;
  return `Can't place this order: ${why}.${fixes ? ` What would work: ${fixes}.` : ""}`;
}

/** Never throws: an internal error becomes "ask" with engine_error. */
export function evaluate(intent: Intent, cart: Cart, cat: Catalog, today: string): GateResult {
  const t0 = performance.now();
  const results: CheckResult[] = [];
  for (const check of CHECKS) {
    try {
      const out = check({ intent, cart, cat, today });
      results.push(...(Array.isArray(out) ? out : [out]));
    } catch (e) {
      results.push(r(check.name || "check", "unknown", "engine_error", `check failed: ${(e as Error).message}`));
    }
  }
  let decided: { decision: Decision; codes: string[] };
  try {
    decided = combine(results);
  } catch (e) {
    decided = { decision: "ask", codes: ["engine_error"] };
  }
  return { ...decided, results, message: message(decided.decision, results, cart), ms: performance.now() - t0 };
}
