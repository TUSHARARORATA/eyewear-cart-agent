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
/** Brands in Lenskart's catalogue (the "Online" suffix dropped). Plain "lenskart" is not a filter: everything is Lenskart. */
export const BRANDS: Record<string, string[]> = {
  "john jacobs": ["john jacobs", "jj"], "vincent chase": ["vincent chase", "vc"], "lenskart air": ["lenskart air", "air flex"],
  "lenskart studio": ["lenskart studio"], "lenskart hustlr": ["hustlr"], "lenskart boost": ["lenskart boost"],
  owndays: ["owndays", "own days"], fossil: ["fossil"], meller: ["meller"], "le petit lunetier": ["le petit lunetier"], "under armour": ["under armour"],
};
/** Frame materials, matched against the catalogue's frame_material. */
export const MATERIALS: Record<string, string[]> = {
  titanium: ["titanium"], acetate: ["acetate"], "stainless steel": ["stainless steel", "steel"], tr90: ["tr90", "tr 90", "tr-90"],
  polycarbonate: ["polycarbonate"], ultem: ["ultem"], metal: ["metal", "metallic"],
};
export const METALLIC = /steel|titanium|^metal|memory metal|g850/i;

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

/** Common Hindi-script shopping words, spelled the way the rules already read them. */
const DEVANAGARI: [RegExp, string][] = [
  [/चश्मा|चश्मे|चश्में/g, " chashma "], [/धूप/g, " dhoop "], [/काला|काले|काली/g, " kaala "], [/नीला|नीले/g, " neela "], [/लाल/g, " laal "],
  [/गोल/g, " gol "], [/सस्ता|सस्ते/g, " sasta "], [/हज़ार|हजार/g, " hazaar "], [/लाख/g, " lakh "], [/रुपये|रुपए|रु\.?/g, " rupaye "], [/तक/g, " tak "],
  [/के अंदर|के अन्दर/g, " ke andar "], [/पुणे/g, " pune "], [/मुंबई|मुम्बई/g, " mumbai "], [/दिल्ली/g, " delhi "], [/बेंगलुरु|बैंगलोर/g, " bengaluru "],
  [/हैदराबाद/g, " hyderabad "], [/चेन्नई/g, " chennai "], [/कोलकाता/g, " kolkata "], [/कल/g, " kal "], [/आज/g, " aaj "], [/नहीं|नही/g, " nahi "],
];

/** Unicode minus and dashes are a minus sign on a prescription; Hindi script and digits are read too. */
function normalise(text: string): string {
  let s = text.replace(/[−–—]/g, "-").replace(/[०-९]/g, (d) => String("०१२३४५६७८९".indexOf(d)));
  for (const [re, to] of DEVANAGARI) s = s.replace(re, to);
  return s;
}

function words(text: string): string {
  return ` ${normalise(text).toLowerCase().replace(/(\d),(\d)/g, "$1$2").replace(/\.(?!\d)/g, " ").replace(/[^a-z0-9.+\-₹% ]/g, " ").replace(/\s+/g, " ")} `;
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

const HINDI_NUM: Record<string, number> = { ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, saat: 7, aath: 8, nau: 9, das: 10, dedh: 1.5, dhai: 2.5, sava: 1.25, saade: 0 };
const SCALE: Record<string, number> = { k: 1000, thousand: 1000, hazaar: 1000, hazar: 1000, lakh: 100000, lac: 100000, lakhs: 100000 };

/** "my face is round" / "gol chehra" describes the face, not the frame wanted. "round frames for my face" is a frame. */
function describesFace(text: string, key: string): boolean {
  return SHAPES[key].some((a) => !new RegExp(`\\b${a}\\s+(frame|frames|chashma|chashme|specs|glasses|wala|wale|shape frames)\\b`).test(text)
    && new RegExp(`\\b(chehra|chehre|face|faced)\\b(\\s+\\w+){0,3}\\s+${a}\\b|\\b${a}\\s+(chehra|chehre|face|faced)\\b`).test(text));
}

export function parseBudget(t: string): number | null {
  const scaled = t.match(/\b(\d+(?:\.\d+)?|ek|do|teen|chaa?r|paa?nch|chhe|saat|aath|nau|das|dedh|dhai)\s*(k|thousand|hazaa?r|lakhs?|lac)\b/);
  if (scaled) {
    const n = (HINDI_NUM[scaled[1]] ?? Number(scaled[1])) * SCALE[scaled[2].replace(/^hazar$/, "hazaar")];
    if (n > 0 && n <= 1000000) return rupees(n);
  }
  const m = t.match(/(?:under|below|within|less than|upto|up to|max|maximum|budget|andar|tak|<)\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d+)?)\s*(k)?/)
    ?? t.match(/(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d+)?)\s*(k)?\s*(?:ke andar|tak|or less|max|budget)/)
    ?? t.match(/([\d,]+(?:\.\d+)?)\s*(k)?\s*(?:ke andar|ke under|tak|se kam|budget)/)
    ?? t.match(/(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d+)?)\s*(k)?/)
    ?? t.match(/\b([\d,]+(?:\.\d+)?)\s*(k)?\s*(?:rupees|rupaye|rupay|rupiya|rs|bucks)\b/)
    ?? t.match(/(?:^|\s)(\d+(?:\.\d+)?)(k)\b/);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, "")) * (m[2] ? 1000 : 1);
  // Any stated amount is a limit, even an impossible one: dropping it would ignore the shopper's budget.
  return n > 0 && n <= 1000000 ? rupees(n) : null;
}

function iso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function parseDeadline(text: string, today: string): string | null {
  // "prescription dated 2 Nov", "eye test on 3 Dec": a date in the past tense is not when the pair is needed.
  const t = text.replace(/\b(dated|issued|written|checked|tested|test(ed)? (on|was)|prescription (date|from|of))\s*(on\s*)?[:\-]?\s*\S+(\s+\S+){0,2}/g, " ");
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
    ?? t.match(new RegExp(`${NUM}\\s*(?:in |for )?(?:both eyes|both|dono aankh\\w*|dono|each eye)`));
  // "reading glasses +2.00": one signed power and no eye named is the same power for both eyes.
  const signed = right || left || b ? [] : [...t.matchAll(/(?:^|\s)([+-]\d{1,2}(?:\.\d{1,2})?)\b/g)].filter((m) => !/\badd\s*(power)?\s*[:=]?\s*$/.test(t.slice(0, m.index! + 1)));
  if (!b && signed.length === 1) both = { sph: Number(signed[0][1]), cyl: 0, axis: null };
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
  const noSun = /\b(sunglass(es)?|shades|goggles)\s+(mat|nahi|nahin|na|not|nako)\b|\b(no|not|don't|dont|without|nahi|mat)\s+(\w+\s+)?(sunglass(es)?|shades|goggles)\b/.test(tc);
  const sunAt = noSun ? -1 : t.search(/\b(sunglass|sunglasses|shades|goggles|chashma dhoop|dhoop)\b/);
  const sun = !noSun && (sunAt >= 0 || /🕶|😎/u.test(message));
  const specsAt = t.search(/\b(specs|spectacles|eyeglasses|frame|frames|chashma|chasma|eyewear|computer glasses|reading glasses)\b/);
  const twoKinds = sun && specsAt >= 0 && /\b(and|aur|plus|also|both|2|two|do)\b/.test(t);
  const rxEarly = parseRx(t);
  const kind = twoKinds ? (specsAt < (sunAt < 0 ? Infinity : sunAt) ? "eyeframe" : "sunglasses")
    : sun ? "sunglasses" : specsAt >= 0 || /\bglasses\b/.test(t) || noSun || rxEarly ? "eyeframe" : null;
  const kindFirm = noSun || (!!rxEarly && !sun);
  const premium = /\b(most premium|premium most|costliest|most expensive|best you have|top of the line|top end|high end|luxury|sabse mehenga|sabse acha|sabse accha)\b/.test(t);
  const faceShapes = pick(t, SHAPES).filter((s) => describesFace(tc, s));
  const notes: string[] = [];
  if (twoKinds || /\b(2|two|do|teen|3|three)\s+(pairs?|frames|chashme|glasses)\b/.test(t)) {
    notes.push(`I'll do one pair per order: here is the ${kind === "sunglasses" ? "sunglasses" : "eyeglasses"} first. When you are happy, say "now the ${kind === "sunglasses" ? "eyeglasses" : "sunglasses"}".`);
  }
  const age = t.match(/\b(\d{1,2})\s*(?:year|yr|saal)s?\s*(?:old|ka|ki)?\b/);
  const kids = /\b(kid|kids|child|children|toddler|baby|bachcha|bachche|bacche|school ?going)\b/.test(t) || (!!age && Number(age[1]) <= 12);
  if (kids) notes.push("There is no kids' range in this catalogue, so these are the narrowest frames we have. For a child, a quick store fitting is safest.");
  const avoidMetal = /\b(no|not|without|nahi|allerg\w*)\b(\s+\w+){0,3}\s+metal\b|\bmetal\b(\s+\w+){0,3}\s+(nahi|mat|allerg\w*|not)\b|\b(nickel|metal)\s+allerg|\bnon[- ]?metal\b/.test(tc);
  const brands = pick(t, BRANDS).filter((b) => !negated(tc, b, BRANDS));
  let materials = pick(t, MATERIALS).filter((m) => !negated(tc, m, MATERIALS) && !(avoidMetal && m === "metal"));
  if (!materials.length && /\b(light ?weight|light|halka|featherweight)\b/.test(t)) materials = ["titanium", "tr90", "ultem"];
  const progressive = /\b(progressive|bifocal|multifocal|varifocal|reading and distance)\b/.test(t) || new RegExp(ADD_POWER.source).test(t);
  const gender = /\b(women|woman|ladies|female|girl|her|mummy|mumma|mom|mother|maa|wife|sister|didi|behen)\b/.test(t) ? "Women"
    : /\b(men|man|gents|male|boy|him|papa|dad|father|pita|pitaji|husband|bhai|brother|bhaiya)\b/.test(t) ? "Men" : null;
  const rx = rxEarly;
  const needsPowerLens = !!rx && (rx.sphRight !== 0 || rx.sphLeft !== 0 || rx.cylRight !== 0 || rx.cylLeft !== 0)
    || /\b(with power|my power|prescription|numbered|power lens|power wale|reading glasses|reading specs|readers|reading chashma|chalisa|power ka chashma)\b/.test(t);
  const code = message.match(/\b(?:code|coupon|promo)\s+([A-Z0-9]{3,15})\b/i);
  const cities = pick(t, CITIES);
  const named = cities.length ? null : t.match(/\b(?:deliver(?:ed|y)?|ship(?:ped)?|send|bhejo|bhej do)\s+(?:it\s+)?(?:to|in)\s+([a-z]{3,20})\b|\b([a-z]{3,20})\s+(?:bhejo|bhej do|mein deliver|me deliver)\b/);
  const cityAsked = named && !NOT_PLACES.has(named[1] ?? named[2]) ? (named[1] ?? named[2]) : null;
  return {
    colors,
    shapes: pick(t, SHAPES).filter((s) => !negated(tc, s, SHAPES) && !describesFace(tc, s)),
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
    ...(brands.length ? { brands } : {}),
    ...(materials.length ? { materials } : {}),
    ...(avoidMetal ? { avoidMetal } : {}),
    ...(premium ? { premium } : {}),
    ...(kindFirm ? { kindFirm } : {}),
    ...(faceShapes.length ? { faceShapes } : {}),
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
    ...(!next.rx && prev.rxFrom ? { rxFrom: prev.rxFrom } : {}),
    ...((next.rx ? next.rxConflict : prev.rxConflict) ? { rxConflict: next.rx ? next.rxConflict : prev.rxConflict } : {}),
    needsPowerLens: prev.needsPowerLens || next.needsPowerLens,
    ...(next.progressive || (prev.progressive && !next.rx) ? { progressive: true } : {}),
    ...((next.brands ?? prev.brands) && !/\b(any|koi bhi) brand\b/.test(t) ? { brands: next.brands ?? prev.brands } : {}),
    ...((next.materials ?? prev.materials) && !/\b(any|koi bhi) material\b/.test(t) ? { materials: next.materials ?? prev.materials } : {}),
    ...(next.avoidMetal || prev.avoidMetal ? { avoidMetal: true } : {}),
    ...(next.premium || prev.premium ? { premium: true } : {}),
    wantedCode: keep(prev.wantedCode, next.wantedCode),
    ...(next.face ?? prev.face ? { face: next.face ?? prev.face } : {}),
    ...(prev.priceBelow != null ? { priceBelow: prev.priceBelow } : {}),
    ...(prev.priceAbove != null ? { priceAbove: prev.priceAbove } : {}),
    manipulation: next.manipulation,
    raw: `${prev.raw}\n${next.raw}`,
  };
}
