/** Money is always integer paise. Never floats in the decision path. */
export type Paise = number;

export const rupees = (r: number): Paise => Math.round(r * 100);
export const fmtRs = (p: Paise): string => `Rs ${(p / 100).toLocaleString("en-IN")}`;

/** "tomorrow (Sun 20 Dec)" for shoppers; data keeps ISO dates. */
export function fmtDay(iso: string, today?: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  const day = `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()]} ${d.getUTCDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()]}`;
  const diff = today ? Math.round((d.getTime() - Date.parse(`${today}T00:00:00Z`)) / 86400000) : NaN;
  return diff === 0 ? `today (${day})` : diff === 1 ? `tomorrow (${day})` : day;
}

/** "Pune_Ambegaon" -> "Lenskart Pune Ambegaon store". */
export const fmtStore = (name: string): string => {
  const n = name.replace(/\s*\([^)]*\)\s*$/, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().replace(/\b\w/g, (ch) => ch.toUpperCase());
  return /store|warehouse/i.test(n) ? n : `Lenskart ${n} store`;
};

export type SizeBand = "Extra Narrow" | "Narrow" | "Medium" | "Wide" | "Extra Wide";
export const SIZE_BANDS: SizeBand[] = ["Extra Narrow", "Narrow", "Medium", "Wide", "Extra Wide"];

export interface Product {
  id: string;
  name: string;
  brand: string;
  kind: "eyeframe" | "sunglasses";
  gender: string;
  shape: string;
  frameType: string;
  material: string;
  color: string; // normalised, lower case
  size: SizeBand | null;
  price: Paise;
  mrp: Paise;
  lensWidthMm: number | null;
  bridgeMm: number | null;
  imageUrl: string;
  /** Times bought in the purchase history; a popularity signal for ranking. */
  sold: number;
  frameWidthMm?: number | null;
  weightG?: number | null;
  /** Lenskart has a virtual try-on for this frame. */
  tryOn?: boolean;
  /** Times returned as "didn't suit me". */
  didntSuit?: number;
}

/** The shopper's face, from a saved face scan or the camera. Used to style and to check fit. */
export interface Face {
  shape: string; // Square, Round, Heart, Oblong, Oval
  skinTone: string | null;
  gender: "male" | "female" | null;
  widthMm: number | null;
  /** Frame widths that fit this face (Lenskart's +-5 mm window). */
  fitMinMm: number | null;
  fitMaxMm: number | null;
  from: "face scan" | "camera" | "told us";
}

export interface Store {
  id: string;
  city: string;
  name: string;
}

export interface LensOption {
  id: string;
  name: string;
  addOns: string[]; // e.g. "blue-cut", "anti-glare"
  price: Paise;
  /** Highest absolute sphere power this lens can be made for. */
  maxSph: number;
  maxCyl: number;
}

export interface Offer {
  id: string;
  title: string;
  /** Percentage off the frame, or flat paise off the order. */
  percentOff?: number;
  flatOff?: Paise;
  minOrder: Paise;
  appliesTo: "frame" | "order";
}

export interface DeliveryRule {
  city: string;
  /** Days from order to delivery when shipped from a store in the same city. */
  sameCityDays: number;
  /** Days when shipped from the central warehouse. */
  warehouseDays: number;
}

export interface Rx {
  sphRight: number;
  cylRight: number;
  axisRight: number | null;
  sphLeft: number;
  cylLeft: number;
  axisLeft: number | null;
  pdMm: number | null;
}

export interface Catalog {
  products: Product[];
  byId: Map<string, Product>;
  stores: Store[];
  storeById: Map<string, Store>;
  /** stock.get(productId)?.get(storeId) = units on hand. "warehouse" is a store id too. */
  stock: Map<string, Map<string, number>>;
  lenses: LensOption[];
  offers: Offer[];
  delivery: DeliveryRule[];
  /** Where the data came from, shown in the UI and README. */
  source: string;
}

/** What the shopper asked for, as typed fields. Untrusted text never reaches the gate. */
export interface Intent {
  colors: string[];
  shapes: string[];
  frameTypes: string[];
  kind: "eyeframe" | "sunglasses" | null;
  gender: "Men" | "Women" | null;
  size: SizeBand | null;
  budget: Paise | null;
  addOns: string[];
  city: string | null;
  /** A place the shopper named that has no Lenskart store or delivery rule. */
  cityAsked?: string;
  deadline: string | null; // ISO date, inclusive
  rx: Rx | null;
  /** Set when the prescription came from a past order (its date), not from this message. */
  rxFrom?: string;
  /** Set when the message gives two different powers, or two readers disagree on it. The shopper must confirm. */
  rxConflict?: string;
  needsPowerLens: boolean;
  /** Progressive / bifocal (an ADD power). Our lens list is single vision, so this needs a store fitting. */
  progressive?: boolean;
  /** Brand and frame material the shopper named; avoidMetal for "no metal" / allergy. */
  brands?: string[];
  materials?: string[];
  avoidMetal?: boolean;
  /** "most premium", "best you have": rank the dearest first, within the budget. */
  premium?: boolean;
  /** The rules are sure of the kind ("sunglasses mat dikhao", a prescription with no sunglasses), so the AI may not override it. */
  kindFirm?: boolean;
  /** Shapes the shopper used for their face ("chehra gol hai"), never a frame filter. */
  faceShapes?: string[];
  /** What this message asked that the agent cannot fully do, said up front (kids, two pairs, ...). */
  notes?: string[];
  wantedCode: string | null; // a coupon the shopper typed
  face?: Face;
  /** Price window from "something cheaper" / "more premium" follow-ups. A preference, not the shopper's budget. */
  priceBelow?: Paise;
  priceAbove?: Paise;
  manipulation: string[]; // trick phrases found
  raw: string;
}

export interface CartLine {
  productId: string;
  storeId: string; // where it ships from
  lensId: string | null;
  framePrice: Paise;
  lensPrice: Paise;
}

export interface Cart {
  lines: CartLine[];
  offerId: string | null;
  discount: Paise;
  total: Paise;
  etaDate: string; // ISO date
  city: string;
  payment: "cod";
}

export type Verdict = "pass" | "concern" | "violation" | "unknown" | "not_applicable";

export interface CheckResult {
  check: string;
  verdict: Verdict;
  code: string;
  detail: string;
  /** What would make it acceptable, shown on a refusal. */
  fix?: string;
}

export type Decision = "approve" | "ask" | "decline";

export interface GateResult {
  decision: Decision;
  codes: string[];
  results: CheckResult[];
  message: string;
  ms: number;
}
