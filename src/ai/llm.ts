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
  "us.amazon.nova-micro-v1:0": [0.035, 0.14],
  "us.amazon.nova-lite-v1:0": [0.06, 0.24],
  "us.amazon.nova-pro-v1:0": [0.8, 3.2],
  "us.anthropic.claude-haiku-4-5-20251001-v1:0": [1, 5],
  "us.anthropic.claude-sonnet-4-5-20250929-v1:0": [3, 15],
  "us.anthropic.claude-haiku-5-5": [0.11, 0.55],
  "us.anthropic.claude-sonnet-5-5": [2.2, 11],
  "amazon.nova-micro-v1:0": [0.035, 0.14],
  "amazon.nova-lite-v1:0": [0.06, 0.24],
  "amazon.nova-pro-v1:0": [0.8, 3.2],
  "anthropic.claude-3-5-haiku-20241022-v1:0": [0.8, 4],
  "anthropic.claude-3-haiku-20240307-v1:0": [0.25, 1.25],
};
const RS_PER_USD = 86;

const OPENAI_MODELS = { small: "gpt-4o-mini", big: "gpt-4o" };
const BEDROCK_MODELS = { small: "us.anthropic.claude-haiku-5-5", big: "us.anthropic.claude-sonnet-5-5" };
export const MODELS = { small: process.env.AI_SMALL_MODEL ?? OPENAI_MODELS.small, big: process.env.AI_BIG_MODEL ?? OPENAI_MODELS.big };

export function costPaise(model: string, inTok: number, outTok: number): number {
  const [i, o] = PRICES[model] ?? [2.5, 10];
  return Math.round(((inTok * i + outTok * o) / 1e6) * RS_PER_USD * 100 * 100) / 100;
}

/** A setting from the environment, or the event starter-kit file. Never logged. */
export function setting(name: string): string | null {
  if (process.env[name]) return process.env[name]!;
  const f = join(homedir(), ".config", "vision-hack", "env");
  if (!existsSync(f)) return null;
  const m = readFileSync(f, "utf8").match(new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=\\s*["']?([^"'\\s]+)`, "m"));
  return m ? m[1] : null;
}

export const apiKey = (): string | null => setting("OPENAI_API_KEY");

/** Budgets per turn, so a bad day cannot run up a bill. */
export const BUDGET = { timeoutMs: 6000, maxCallsPerTurn: 3, maxPaisePerTurn: 100 };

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

type BedrockAuth = { bearer: string } | { accessKeyId: string; secretAccessKey: string; sessionToken?: string };

/**
 * Amazon Bedrock through the Converse API. JSON comes back by forcing one tool call whose input
 * schema is ours, the Bedrock equivalent of OpenAI's json_schema mode.
 */
export class BedrockClient implements LlmClient {
  private cache = new Map<string, LlmResponse>();
  /** Newer models reject `temperature`; learned on the first refusal. */
  private noTemperature = new Set<string>();
  /** Some models (with built-in reasoning) refuse a forced tool; they get "auto" plus the instruction in the prompt. */
  private noForcedTool = new Set<string>();
  constructor(private auth: BedrockAuth, private region = setting("AWS_REGION") ?? setting("AWS_DEFAULT_REGION") ?? "us-east-1") {}

  async json(req: LlmRequest): Promise<LlmResponse> {
    const model = MODELS[req.tier];
    const k = createHash("sha256").update(JSON.stringify([model, req.system, req.user])).digest("hex");
    const hit = this.cache.get(k);
    if (hit) return { ...hit, cached: true, costPaise: 0, ms: 0 };
    const t0 = performance.now();
    const body = {
      system: [{ text: `${req.system}\n\nAnswer only by calling the ${req.schemaName} tool.` }],
      messages: [{ role: "user", content: [{ text: req.user }] }],
      inferenceConfig: { maxTokens: req.maxTokens, temperature: 0 },
      toolConfig: {
        tools: [{ toolSpec: { name: req.schemaName, description: "Return the answer in this exact shape.", inputSchema: { json: req.schema } } }],
        toolChoice: { tool: { name: req.schemaName } },
      },
    };
    const adapt = () => {
      if (this.noTemperature.has(model)) delete (body.inferenceConfig as { temperature?: number }).temperature;
      if (this.noForcedTool.has(model)) (body.toolConfig as { toolChoice: object }).toolChoice = { auto: {} };
    };
    adapt();
    let res: ConverseOut | undefined;
    for (let attempt = 0; !res; attempt++) {
      try {
        res = await this.converse(model, body);
      } catch (e) {
        const msg = (e as Error).message;
        if (attempt < 2 && /temperature/i.test(msg)) this.noTemperature.add(model);
        else if (attempt < 2 && /tool_choice/i.test(msg)) this.noForcedTool.add(model);
        else throw e;
        adapt();
      }
    }
    const use = res.output?.message?.content?.find((c) => c.toolUse)?.toolUse;
    if (!use) throw new Error("model call failed: no structured answer");
    const out: LlmResponse = {
      json: use.input,
      model,
      inputTokens: res.usage?.inputTokens ?? 0,
      outputTokens: res.usage?.outputTokens ?? 0,
      costPaise: costPaise(model, res.usage?.inputTokens ?? 0, res.usage?.outputTokens ?? 0),
      ms: Math.round(performance.now() - t0),
      cached: false,
    };
    this.cache.set(k, out);
    return out;
  }

  private async converse(model: string, body: object): Promise<ConverseOut> {
    if ("bearer" in this.auth) {
      const res = await fetch(`https://bedrock-runtime.${this.region}.amazonaws.com/model/${encodeURIComponent(model)}/converse`, {
        method: "POST",
        signal: AbortSignal.timeout(BUDGET.timeoutMs),
        headers: { "content-type": "application/json", authorization: `Bearer ${this.auth.bearer}` },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const why = ((await res.json().catch(() => ({}))) as { message?: string }).message ?? "";
        throw new Error(`model call failed: HTTP ${res.status}${why ? ` (${why.slice(0, 160)})` : ""}`);
      }
      return (await res.json()) as ConverseOut;
    }
    const { BedrockRuntimeClient, ConverseCommand } = await import("@aws-sdk/client-bedrock-runtime");
    const sdk = new BedrockRuntimeClient({ region: this.region, credentials: this.auth });
    const out = await sdk.send(new ConverseCommand({ modelId: model, ...body } as never), { abortSignal: AbortSignal.timeout(BUDGET.timeoutMs) });
    return out as unknown as ConverseOut;
  }
}

interface ConverseOut {
  output?: { message?: { content?: { toolUse?: { input: unknown } }[] } };
  usage?: { inputTokens: number; outputTokens: number };
}

/** Bedrock credentials: an API key (bearer) first, then AWS access keys. */
export function bedrockAuth(): BedrockAuth | null {
  const bearer = setting("BEDROCK_API_KEY") ?? setting("AWS_BEARER_TOKEN_BEDROCK");
  if (bearer) return { bearer };
  const id = setting("AWS_ACCESS_KEY_ID"), secret = setting("AWS_SECRET_ACCESS_KEY");
  if (id && secret) return { accessKeyId: id, secretAccessKey: secret, sessionToken: setting("AWS_SESSION_TOKEN") ?? undefined };
  return null;
}

let client: LlmClient | null | undefined;
/** The live client, or null when there is no key (the app then runs on rules only). OpenAI first, then Bedrock. */
export function defaultClient(): LlmClient | null {
  if (client === undefined) {
    client = null;
    if (process.env.AI === "off") return client;
    const key = apiKey();
    const aws = bedrockAuth();
    if (key && process.env.AI_PROVIDER !== "bedrock") client = new OpenAiClient(key);
    else if (aws) {
      MODELS.small = setting("AI_SMALL_MODEL") ?? BEDROCK_MODELS.small;
      MODELS.big = setting("AI_BIG_MODEL") ?? BEDROCK_MODELS.big;
      client = new BedrockClient(aws);
    }
  }
  return client;
}

/** Which provider is live, for the status line. */
export function provider(): string {
  const c = defaultClient();
  return c instanceof BedrockClient ? "Amazon Bedrock" : c ? "OpenAI" : "none";
}
