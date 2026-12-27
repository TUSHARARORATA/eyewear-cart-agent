import type { Intent } from "../types.js";
/** The static copy ships no AI client: it has no key and no server to hide one on. Rules only. */
export const MODELS = { small: "none", big: "none" };
export const defaultClient = () => null;
export const provider = () => null;
/** The staff PIN is a real secret on the server. Here there is nothing to protect, so the page shows it. */
export const setting = (name: string): string | undefined => (name === "STAFF_PIN" ? "2468" : undefined);
export async function understand(): Promise<{ intent: Intent; steps: [] }> {
  throw new Error("the static copy has no AI reader");
}
