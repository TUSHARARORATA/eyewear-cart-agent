/**
 * Browser stand-ins for the few Node modules the real server imports, used only by the static copy
 * (scripts/build-pages.mjs). "Files" are the request sets built into the page plus this tab's
 * sessionStorage, so orders and captured tests go when the tab closes. Nothing leaves the browser.
 */
declare const __EVALS__: Record<string, unknown>;

const slot = (path: string) => `cartcheck:${path}`;
const saved = (path: string): string | null => {
  try { return sessionStorage.getItem(slot(path)); } catch { return null; }
};

export const existsSync = (path: string): boolean => path in __EVALS__ || saved(path) != null;
export function readFileSync(path: string): string {
  if (path in __EVALS__) return JSON.stringify(__EVALS__[path]);
  const text = saved(path);
  if (text == null) throw new Error(`${path} is not part of the static copy`);
  return text;
}
export function writeFileSync(path: string, text: string): void {
  try { sessionStorage.setItem(slot(path), text); } catch { /* private mode: keep it in memory only */ }
}
export const mkdirSync = (): void => {};
export const join = (...parts: string[]): string => parts.join("/");

export const randomUUID = (): string => crypto.randomUUID();
export const randomInt = (max: number): number => crypto.getRandomValues(new Uint32Array(1))[0] % max;
export const timingSafeEqual = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
export const Buffer = { from: (s: string) => new TextEncoder().encode(s) };

/** Instead of opening a port, hand the app's routes to the page. */
export function serve(o: { fetch: (r: Request) => Response | Promise<Response> }): void {
  (globalThis as unknown as Record<string, unknown>).cartServer = async (path: string, init?: RequestInit) => o.fetch(new Request(`http://in-page${path}`, init));
}
