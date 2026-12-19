import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** One model call returning JSON. Anything that implements this can be plugged in (OpenAI, a fake in tests). */
export interface LlmClient {
  json(req: LlmRequest): Promise<LlmResponse>;
}

export interface LlmRequest {
  tier: "small" | "big";
  system: string;
  user: string;
  schemaName: string;
  schema: object;
  maxTokens: number;
}

export interface LlmResponse {
  json: unknown;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costPaise: number;
  ms: number;
  cached: boolean;
}

/** USD per million tokens [input, output]. Override with env if the event gives other models. */
const PRICES: Record<string, [number, number]> = {
  "gpt-4o-mini": [0.15, 0.6],
  "gpt-4.1-mini": [0.4, 1.6],
  "gpt-4.1-nano": [0.1, 0.4],
  "gpt-4o": [2.5, 10],
  "gpt-4.1": [2, 8],
};
const RS_PER_USD = 86;

export const MODELS = {
  small: process.env.AI_SMALL_MODEL ?? "gpt-4o-mini",
  big: process.env.AI_BIG_MODEL ?? "gpt-4o",
};

export function costPaise(model: string, inTok: number, outTok: number): number {
  const [i, o] = PRICES[model] ?? [2.5, 10];
  return Math.round(((inTok * i + outTok * o) / 1e6) * RS_PER_USD * 100 * 100) / 100;
}

/** Key from the environment, or the event starter-kit file. Never logged. */
export function apiKey(): string | null {
  if (process.env.OPENAI_API_KEY) return process.env.OPENAI_API_KEY;
  const f = join(homedir(), ".config", "vision-hack", "env");
  if (!existsSync(f)) return null;
  const m = readFileSync(f, "utf8").match(/^\s*(?:export\s+)?OPENAI_API_KEY\s*=\s*["']?([^"'\s]+)/m);
  return m ? m[1] : null;
}

/** Budgets per turn, so a bad day cannot run up a bill. */
export const BUDGET = { timeoutMs: 6000, maxCallsPerTurn: 3, maxPaisePerTurn: 50 };

export class OpenAiClient implements LlmClient {
  private cache = new Map<string, LlmResponse>();
  constructor(private key: string, private base = process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1") {}

  async json(req: LlmRequest): Promise<LlmResponse> {
    const model = MODELS[req.tier];
    const k = createHash("sha256").update(JSON.stringify([model, req.system, req.user])).digest("hex");
    const hit = this.cache.get(k);
    if (hit) return { ...hit, cached: true, costPaise: 0, ms: 0 };
    const t0 = performance.now();
    const res = await fetch(`${this.base}/chat/completions`, {
      method: "POST",
      signal: AbortSignal.timeout(BUDGET.timeoutMs),
      headers: { "content-type": "application/json", authorization: `Bearer ${this.key}` },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: req.maxTokens,
        messages: [{ role: "system", content: req.system }, { role: "user", content: req.user }],
        response_format: { type: "json_schema", json_schema: { name: req.schemaName, strict: true, schema: req.schema } },
      }),
    });
    if (!res.ok) throw new Error(`model call failed: HTTP ${res.status}`);
    const body = (await res.json()) as { choices: { message: { content: string } }[]; usage: { prompt_tokens: number; completion_tokens: number } };
    const out: LlmResponse = {
      json: JSON.parse(body.choices[0].message.content),
      model,
      inputTokens: body.usage.prompt_tokens,
      outputTokens: body.usage.completion_tokens,
      costPaise: costPaise(model, body.usage.prompt_tokens, body.usage.completion_tokens),
      ms: Math.round(performance.now() - t0),
      cached: false,
    };
    this.cache.set(k, out);
    return out;
  }
}

let client: LlmClient | null | undefined;
/** The live client, or null when there is no key (the app then runs on rules only). */
export function defaultClient(): LlmClient | null {
  if (client === undefined) {
    const key = process.env.AI === "off" ? null : apiKey();
    client = key ? new OpenAiClient(key) : null;
  }
  return client;
}
