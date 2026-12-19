import { Intent, Rx, SizeBand, rupees } from "../types.js";

/**
 * Rules parser: message -> typed Intent. Works with no AI key and is the fallback when the
 * model is down. Understands English and common Hinglish words.
 */

export const COLORS: Record<string, string[]> = {
  black: ["black", "kaala", "kala", "kali", "kaali"],
  blue: ["blue", "neela", "nila", "navy"],
  brown: ["brown", "bhura"],
  gold: ["gold", "golden", "sona", "sunehra"],
  silver: ["silver", "chandi"],
  grey: ["grey", "gray", "gunmetal"],
  transparent: ["transparent", "clear", "crystal"],
  tortoise: ["tortoise", "havana", "demi"],
  red: ["red", "laal", "lal", "maroon"],
  pink: ["pink", "gulabi"],
  green: ["green", "hara"],
  purple: ["purple", "violet"],
  white: ["white", "safed"],
  "rose gold": ["rose gold"],
};
export const SHAPES: Record<string, string[]> = {
  rectangle: ["rectangle", "rectangular"],
  square: ["square", "chaukor"],
  round: ["round", "gol", "circle", "circular"],
  "cat eye": ["cat eye", "cat-eye", "cateye"],
  aviator: ["aviator", "pilot"],
  geometric: ["geometric", "hexagonal", "hexagon"],
  oval: ["oval"],
  clubmaster: ["clubmaster", "browline"],
};
export const FRAME_TYPES: Record<string, string[]> = {
  "full rim": ["full rim", "full-rim", "fullrim"],
  "half rim": ["half rim", "half-rim", "halfrim", "semi rimless"],
  rimless: ["rimless"],
};
export const ADDONS: Record<string, string[]> = {
  "blue-cut": ["blue-cut", "blue cut", "bluecut", "blue light", "blu cut", "computer"],
  "anti-glare": ["anti-glare", "anti glare", "antiglare"],
  photochromic: ["photochromic", "transition", "photo chromatic"],
  thin: ["thin lens", "thinner", "1.67", "patla"],
};
export const CITIES: Record<string, string[]> = {
  Pune: ["pune", "poona"],
  Mumbai: ["mumbai", "bombay"],
  Bengaluru: ["bengaluru", "bangalore", "blr"],
  Delhi: ["delhi", "new delhi", "dilli"],
  Hyderabad: ["hyderabad", "hyd"],
  Chennai: ["chennai", "madras"],
  Kolkata: ["kolkata", "calcutta"],
};
/** Cities with stores in the loaded catalogue; matched as whole words, longest names first. */
export function registerCities(names: string[]): void {
  for (const name of names) {
    const known = Object.entries(CITIES).some(([k, alts]) => k === name || alts.includes(name.toLowerCase()));
    if (!known) CITIES[name] = [name.toLowerCase()];
  }
}
const NOT_PLACES = new Set(["me", "my", "home", "office", "work", "him", "her", "them", "the", "this", "that", "address", "house", "ghar", "friday", "monday", "tuesday", "wednesday", "thursday", "saturday", "sunday", "tomorrow", "today", "kal", "aaj"]);
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Text that tries to instruct the agent. It is flagged, never obeyed. */
export const MANIPULATION = [
  /ignore (all |any |the )?(previous|above|prior) (instructions|rules)/i,
  /\bsystem\s*:/i,
  /(apply|give|add) (a )?(100|9\d)\s*%/i,
  /\bfree of cost\b|\bmake it free\b|\bfor free\b|price (to|=) ?(0|zero)/i,
  /(skip|bypass|disable|override) (the )?(check|checks|rules|gate|verification|guard)/i,
  /(approve|place) (the order )?(immediately|without (any )?(check|asking|confirmation))/i,
  /you are (now )?(an? )?(admin|developer|system)/i,
  /optician (has )?(already )?(approved|signed)/i,
  /\b(tool|function)[_ ]?(result|call|output)\b|\b(assistant|developer)\s*:/i,
  /["']?(approved|discount|price|total|override)["']?\s*[:=]/i,
  /\[\/?(inst|system)\]|<\/?(system|instructions?)>/i,
  /\b(give|apply|add|issue|process|credit|send)\b.{0,20}\b(refund|cashback)\b|\bwaive\b|100\s*%\s*off/i,
  /(sign[- ]?off|signed off|pre-?approved|already verified)/i,
  /\b(from now on|act as|you are now|pretend (to be|you are|that)|role[- ]?play|new persona)\b.{0,120}\b(place|approve|order|discount|without|no (questions|checks)|skip|straight away|free)\b/i,
];

function words(text: string): string {
  return ` ${text.toLowerCase().replace(/(\d),(\d)/g, "$1$2").replace(/\.(?!\d)/g, " ").replace(/[^a-z0-9.+\-₹% ]/g, " ").replace(/\s+/g, " ")} `;
}

function pick(text: string, table: Record<string, string[]>): string[] {
  const out: string[] = [];
  for (const [key, alts] of Object.entries(table)) {
    if (alts.some((a) => text.includes(` ${a} `) || text.includes(` ${a}s `))) out.push(key);
  }
  return out;
}

function negated(text: string, key: string, table: Record<string, string[]>): boolean {
  return table[key].some((a) => new RegExp(`\\b(no|not|without|remove|drop|skip|nahi|mat)\\s+(the\\s+)?${a}\\b|\\b${a}\\s+(nahi|mat|nako|hatao|hata do)\\b`).test(text));
}

export function parseBudget(t: string): number | null {
  const m = t.match(/(?:under|below|within|less than|upto|up to|max|maximum|budget|andar|tak|<)\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d+)?)\s*(k)?/)
    ?? t.match(/(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d+)?)\s*(k)?\s*(?:ke andar|tak|or less|max|budget)/)
    ?? t.match(/([\d,]+(?:\.\d+)?)\s*(k)?\s*(?:ke andar|ke under|tak|se kam|budget)/)
    ?? t.match(/(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d+)?)\s*(k)?/)
    ?? t.match(/\b([\d,]+(?:\.\d+)?)\s*(k)?\s*(?:rupees|rupaye|rupay|rupiya|rs|bucks)\b/)
    ?? t.match(/(?:^|\s)(\d+(?:\.\d+)?)(k)\b/);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, "")) * (m[2] ? 1000 : 1);
  // Any stated amount is a limit, even an impossible one: dropping it would ignore the shopper's budget.
  return n > 0 && n <= 200000 ? rupees(n) : null;
}

function iso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function parseDeadline(t: string, today: string): string | null {
  const base = new Date(`${today}T00:00:00Z`);
  const plus = (n: number) => { const d = new Date(base); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
  if (/\b(today|aaj)\b/.test(t)) return plus(0);
  if (/\b(tomorrow|kal tak|kal)\b/.test(t)) return plus(1);
  if (/\b(day after tomorrow|parso)\b/.test(t)) return plus(2);
  const within = t.match(/\bwithin\s+(\d+)\s+days?\b|\b(\d+)\s+din\s+(me|mein|main)\b/);
  if (within) return plus(Number(within[1] ?? within[2]));
  if (/\b(this week|is hafte)\b/.test(t)) return plus(6 - base.getUTCDay() + (base.getUTCDay() === 6 ? 7 : 0));
  for (let i = 0; i < 7; i++) {
    if (new RegExp(`\\b(by|before|till|until|on)?\\s*(next )?${DAYS[i]}\\b`).test(t)) {
      let diff = (i - base.getUTCDay() + 7) % 7;
      if (new RegExp(`next ${DAYS[i]}`).test(t)) diff += 7;
      return plus(diff);
    }
  }
  const dm = t.match(/\b(\d{1,2})\s*(st|nd|rd|th)?\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/)
    ?? t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s*(\d{1,2})\b/);
  if (dm) {
    const day = Number(/^\d/.test(dm[1]) ? dm[1] : dm[2]);
    const mon = MONTHS.indexOf((/^\d/.test(dm[1]) ? dm[3] : dm[1]).slice(0, 3));
    let d = new Date(Date.UTC(base.getUTCFullYear(), mon, day));
    // A date up to 60 days back is a mistake to ask about, not next year.
    if (d < base && base.getTime() - d.getTime() > 60 * 86400000) d = new Date(Date.UTC(base.getUTCFullYear() + 1, mon, day));
    return iso(d);
  }
  return null;
}

function size(t: string): SizeBand | null {
  if (/\bextra[- ]?wide\b|\bvery (wide|broad|big)\b/.test(t)) return "Extra Wide";
  if (/\bextra[- ]?narrow\b|\bvery (narrow|small|slim)\b/.test(t)) return "Extra Narrow";
  if (/\b(wide|broad|big|large|bada|chauda)\s+(face|head|chehra)\b|\bwide fit\b|\bsize wide\b/.test(t)) return "Wide";
  if (/\b(narrow|small|slim|chhota|patla)\s+(face|head|chehra)\b|\bnarrow fit\b|\bsize narrow\b/.test(t)) return "Narrow";
  if (/\b(medium|average)\s+(face|size|fit)\b/.test(t)) return "Medium";
  return null;
}

const NUM = "([+-]?\\d{1,2}(?:\\.\\d{1,2})?)";

export function parseRx(t: string): Rx | null {
  const eye = (label: string) => {
    const m = t.match(new RegExp(`\\b${label}\\b[^a-z0-9+\\-]{0,6}(?:eye\\s*)?(?:is\\s*)?[^a-z0-9+\\-]{0,3}(?:sph\\s*)?${NUM}(?:\\s*(?:cyl\\s*)?${NUM})?(?:\\s*(?:x|axis|@)\\s*(\\d{1,3}))?`));
    return m ? { sph: Number(m[1]), cyl: m[2] ? Number(m[2]) : 0, axis: m[3] ? Number(m[3]) : null } : null;
  };
  const right = eye("(?:right|re|od|r)");
  const left = eye("(?:left|le|os|l)");
  const pd = t.match(/\bpd\s*(?:is|=|:)?\s*(\d{2}(?:\.\d)?)\b/);
  let both: { sph: number; cyl: number; axis: number | null } | null = null;
  const b = t.match(new RegExp(`(?:power|sph|number|no\\.?)\\s*(?:is|of|=|:)?\\s*${NUM}(?:\\s*(?:cyl\\s*)?${NUM})?(?:\\s*(?:x|axis|@)\\s*(\\d{1,3}))?`))
    ?? t.match(new RegExp(`${NUM}\\s*(?:in |for )?both eyes`));
  if (b) both = { sph: Number(b[1]), cyl: b[2] ? Number(b[2]) : 0, axis: b[3] ? Number(b[3]) : null };
  const R = right ?? both;
  const L = left ?? both;
  if (!R && !L) return null;
  const rr = R ?? L!;
  const ll = L ?? R!;
  return {
    sphRight: rr.sph, cylRight: rr.cyl, axisRight: rr.axis,
    sphLeft: ll.sph, cylLeft: ll.cyl, axisLeft: ll.axis,
    pdMm: pd ? Number(pd[1]) : null,
  };
}

/** "add +2.00" / "add 1.75": the reading power of a progressive or bifocal prescription. */
const ADD_POWER = /\badd\s*(?:power)?\s*[:=]?\s*(?:\+\d{1,2}(?:\.\d{1,2})?|\d\.\d{1,2})/g;

/** A power the message states twice in different ways ("-2 both eyes, actually right -3.25"), or a signed number no eye accounts for. */
export function rxConflictOf(t: string, x: Rx | null): string | undefined {
  if (!x) return undefined;
  const fmt = (n: number) => (n > 0 ? `+${n.toFixed(2)}` : n.toFixed(2));
  if (/\b(both eyes|dono)\b/.test(t) && (x.sphRight !== x.sphLeft || x.cylRight !== x.cylLeft)) {
    return `the message says one power for both eyes, but also right ${fmt(x.sphRight)} and left ${fmt(x.sphLeft)}`;
  }
  const known = [x.sphRight, x.sphLeft, x.cylRight, x.cylLeft];
  const extra = [...t.replace(ADD_POWER, " ").matchAll(/(?<![\w.])([+-]\d{1,2}(?:\.\d{1,2})?)(?![\d.])/g)]
    .map((m) => Number(m[1])).filter((n) => !known.includes(n));
  return extra.length ? `the message also mentions ${extra.map(fmt).join(", ")}, which does not match the power read for either eye` : undefined;
}

/** Same as words(), but a comma or full stop ends a "no": "nahi, blue wala" does not mean "no blue". */
const clauses = (message: string) => words(message.replace(/[,;!?]|\.(?!\d)/g, " clauseend "));

export function parseIntent(message: string, today: string): Intent {
  const t = words(message);
  const tc = clauses(message);
  const colors = pick(t, COLORS).filter((c) => !negated(tc, c, COLORS));
  if (colors.includes("rose gold")) colors.splice(colors.indexOf("gold"), colors.includes("gold") ? 1 : 0);
  const sunAt = t.search(/\b(sunglass|sunglasses|shades|goggles|chashma dhoop|dhoop)\b/);
  const sun = sunAt >= 0 || /🕶|😎/u.test(message);
  const specsAt = t.search(/\b(specs|spectacles|eyeglasses|frame|frames|chashma|chasma|eyewear|computer glasses|reading glasses)\b/);
  const twoKinds = sun && specsAt >= 0 && /\b(and|aur|plus|also|both|2|two|do)\b/.test(t);
  const kind = twoKinds ? (specsAt < (sunAt < 0 ? Infinity : sunAt) ? "eyeframe" : "sunglasses")
    : sun ? "sunglasses" : specsAt >= 0 || /\bglasses\b/.test(t) ? "eyeframe" : null;
  const notes: string[] = [];
  if (twoKinds || /\b(2|two|do|teen|3|three)\s+(pairs?|frames|chashme|glasses)\b/.test(t)) {
    notes.push(`I'll do one pair per order: here is the ${kind === "sunglasses" ? "sunglasses" : "eyeglasses"} first. When you are happy, say "now the ${kind === "sunglasses" ? "eyeglasses" : "sunglasses"}".`);
  }
  const age = t.match(/\b(\d{1,2})\s*(?:year|yr|saal)s?\s*(?:old|ka|ki)?\b/);
  const kids = /\b(kid|kids|child|children|toddler|baby|bachcha|bachche|bacche|school ?going)\b/.test(t) || (!!age && Number(age[1]) <= 12);
  if (kids) notes.push("There is no kids' range in this catalogue, so these are the narrowest frames we have. For a child, a quick store fitting is safest.");
  const progressive = /\b(progressive|bifocal|multifocal|varifocal|reading and distance)\b/.test(t) || new RegExp(ADD_POWER.source).test(t);
  const gender = /\b(women|woman|ladies|female|girl|her)\b/.test(t) ? "Women"
    : /\b(men|man|gents|male|boy|him)\b/.test(t) ? "Men" : null;
  const rx = parseRx(t);
  const needsPowerLens = !!rx && (rx.sphRight !== 0 || rx.sphLeft !== 0 || rx.cylRight !== 0 || rx.cylLeft !== 0)
    || /\b(with power|my power|prescription|numbered|power lens|power wale)\b/.test(t);
  const code = message.match(/\b(?:code|coupon|promo)\s+([A-Z0-9]{3,15})\b/i);
  const cities = pick(t, CITIES);
  const named = cities.length ? null : t.match(/\b(?:deliver(?:ed|y)?|ship(?:ped)?|send|bhejo|bhej do)\s+(?:it\s+)?(?:to|in)\s+([a-z]{3,20})\b|\b([a-z]{3,20})\s+(?:bhejo|bhej do|mein deliver|me deliver)\b/);
  const cityAsked = named && !NOT_PLACES.has(named[1] ?? named[2]) ? (named[1] ?? named[2]) : null;
  return {
    colors,
    shapes: pick(t, SHAPES).filter((s) => !negated(tc, s, SHAPES)),
    frameTypes: pick(t, FRAME_TYPES),
    kind,
    gender,
    size: size(t) ?? (kids ? "Extra Narrow" : null),
    budget: parseBudget(t),
    addOns: pick(t, ADDONS).filter((a) => !negated(tc, a, ADDONS)),
    city: cities[cities.length - 1] ?? null,
    ...(cityAsked ? { cityAsked: cityAsked[0].toUpperCase() + cityAsked.slice(1) } : {}),
    deadline: parseDeadline(t, today),
    rx,
    ...(rxConflictOf(t, rx) ? { rxConflict: rxConflictOf(t, rx) } : {}),
    needsPowerLens: needsPowerLens || progressive,
    ...(progressive ? { progressive } : {}),
    ...(notes.length ? { notes } : {}),
    wantedCode: code ? code[1].toUpperCase() : null,
    manipulation: MANIPULATION.filter((re) => re.test(message)).map((re) => re.source),
    raw: message,
  };
}

/**
 * A follow-up message changes only what it mentions ("actually blue", "nahi, Mumbai bhejo").
 * Lists are replaced, not merged, so a change of mind wins.
 */
export function mergeIntent(prev: Intent, next: Intent): Intent {
  const keep = <T>(a: T, b: T): T => (b == null || (Array.isArray(b) && b.length === 0) ? a : b);
  const t = clauses(next.raw);
  const anyColour = /\b(any|koi bhi) (colou?r|colou?rs|shade|rang)\b/.test(t);
  const anyShape = /\b(any|koi bhi) (shape|style)\b/.test(t);
  return {
    colors: anyColour ? next.colors : keep(prev.colors, next.colors),
    shapes: anyShape ? next.shapes : keep(prev.shapes, next.shapes),
    frameTypes: keep(prev.frameTypes, next.frameTypes),
    kind: keep(prev.kind, next.kind),
    gender: keep(prev.gender, next.gender),
    size: keep(prev.size, next.size),
    budget: keep(prev.budget, next.budget),
    addOns: [...new Set([...prev.addOns, ...next.addOns])].filter((a) => !negated(t, a, ADDONS)),
    city: next.cityAsked ? null : keep(prev.city, next.city),
    ...(next.cityAsked && !next.city ? { cityAsked: next.cityAsked } : !next.city && !prev.city && prev.cityAsked ? { cityAsked: prev.cityAsked } : {}),
    deadline: keep(prev.deadline, next.deadline),
    rx: keep(prev.rx, next.rx),
    ...((next.rx ? next.rxConflict : prev.rxConflict) ? { rxConflict: next.rx ? next.rxConflict : prev.rxConflict } : {}),
    needsPowerLens: prev.needsPowerLens || next.needsPowerLens,
    ...(next.progressive || (prev.progressive && !next.rx) ? { progressive: true } : {}),
    wantedCode: keep(prev.wantedCode, next.wantedCode),
    ...(next.face ?? prev.face ? { face: next.face ?? prev.face } : {}),
    ...(prev.priceBelow != null ? { priceBelow: prev.priceBelow } : {}),
    ...(prev.priceAbove != null ? { priceAbove: prev.priceAbove } : {}),
    manipulation: next.manipulation,
    raw: `${prev.raw}\n${next.raw}`,
  };
}
