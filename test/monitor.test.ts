import { describe, expect, it } from "vitest";
import { Monitor } from "../src/agent/monitor.js";

const ok = { ms: 900, costPaise: 5, degraded: false, noCart: false };

describe("live drift monitor", () => {
  it("stays on AI while turns are healthy", () => {
    const m = new Monitor();
    for (let i = 0; i < 20; i++) m.record(ok, 1000);
    expect(m.fallback(1000)).toBe(false);
    expect(m.status(1000).mode).toBe("AI reader on");
  });

  it("switches to rules when the model keeps failing, then comes back after the cool-off", () => {
    const m = new Monitor();
    for (let i = 0; i < 10; i++) m.record({ ...ok, degraded: true }, 1000);
    expect(m.fallback(1000)).toBe(true);
    expect(m.status(1000).reason).toMatch(/model failure/);
    expect(m.events.at(-1)?.what).toMatch(/AI reader off/);
    expect(m.fallback(1000 + 5 * 60_000 + 1)).toBe(false);
  });

  it("switches on slow p95 or high spend", () => {
    const slow = new Monitor();
    for (let i = 0; i < 10; i++) slow.record({ ...ok, ms: 12000 }, 0);
    expect(slow.fallback(0)).toBe(true);
    const dear = new Monitor();
    for (let i = 0; i < 10; i++) dear.record({ ...ok, costPaise: 90 }, 0);
    expect(dear.fallback(0)).toBe(true);
  });

  it("flags a no-cart spike for a person without switching anything off", () => {
    const m = new Monitor();
    for (let i = 0; i < 10; i++) m.record({ ...ok, noCart: true }, 0);
    expect(m.fallback(0)).toBe(false);
    expect(m.events.some((e) => e.what.startsWith("anomaly"))).toBe(true);
  });
});
