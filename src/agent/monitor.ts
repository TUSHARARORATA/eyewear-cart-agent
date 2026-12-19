/**
 * Post-deploy watch on live turns. Over a rolling window it tracks p95 time, model failures
 * ("degraded"), spend and the share of shoppers who get no cart. When time, failures or spend
 * drift past a limit, it switches the AI reader off for a cool-off period (rules keep serving:
 * the safe fallback) and logs why. No-cart drift is flagged for a person, not auto-acted on.
 */
export interface Sample { ms: number; costPaise: number; degraded: boolean; noCart: boolean }

export const MONITOR_LIMITS = { window: 40, minSamples: 8, p95Ms: 8000, degradedShare: 0.3, avgPaise: 60, noCartShare: 0.6, coolOffMs: 5 * 60_000 };

export class Monitor {
  private samples: Sample[] = [];
  private until = 0;
  reason = "";
  readonly events: { at: string; what: string }[] = [];

  constructor(private limits = MONITOR_LIMITS) {}

  /** True while the AI reader is switched off. */
  fallback(now = Date.now()): boolean {
    return now < this.until;
  }

  record(s: Sample, now = Date.now()): void {
    this.samples.push(s);
    if (this.samples.length > this.limits.window) this.samples.shift();
    const st = this.stats();
    if (st.n < this.limits.minSamples) return;
    const why = st.p95Ms > this.limits.p95Ms ? `p95 ${st.p95Ms} ms is over ${this.limits.p95Ms} ms`
      : st.degradedShare > this.limits.degradedShare ? `${Math.round(st.degradedShare * 100)}% of turns had a model failure`
      : st.avgPaise > this.limits.avgPaise ? `average spend ${st.avgPaise} paise is over ${this.limits.avgPaise}`
      : null;
    if (why && !this.fallback(now)) {
      this.until = now + this.limits.coolOffMs;
      this.reason = why;
      this.log(`drift: ${why}; AI reader off for ${this.limits.coolOffMs / 60000} min, rules serving`, now);
      this.samples = [];
    }
    if (st.noCartShare > this.limits.noCartShare && !this.events.some((e) => e.what.startsWith("anomaly") && now - Date.parse(e.at) < this.limits.coolOffMs)) {
      this.log(`anomaly: ${Math.round(st.noCartShare * 100)}% of recent shoppers got no cart; flagged for a person (stock or data issue?)`, now);
    }
  }

  reset(now = Date.now()): void {
    this.until = 0;
    this.reason = "";
    this.samples = [];
    this.log("reset by staff: AI reader back on", now);
  }

  stats() {
    const n = this.samples.length;
    const ms = this.samples.map((s) => s.ms).sort((a, b) => a - b);
    const share = (f: (s: Sample) => boolean) => (n ? this.samples.filter(f).length / n : 0);
    return {
      n,
      p95Ms: n ? Math.round(ms[Math.min(n - 1, Math.ceil(n * 0.95) - 1)]) : 0,
      avgPaise: n ? Math.round((this.samples.reduce((a, s) => a + s.costPaise, 0) / n) * 100) / 100 : 0,
      degradedShare: share((s) => s.degraded),
      noCartShare: share((s) => s.noCart),
    };
  }

  status(now = Date.now()) {
    return {
      mode: this.fallback(now) ? "rules only (safe fallback)" : "AI reader on",
      reason: this.fallback(now) ? this.reason : null,
      backOnAt: this.fallback(now) ? new Date(this.until).toISOString() : null,
      window: this.stats(),
      limits: this.limits,
      events: this.events.slice(-10).reverse(),
    };
  }

  private log(what: string, now: number) {
    this.events.push({ at: new Date(now).toISOString(), what });
    if (this.events.length > 50) this.events.shift();
  }
}
