// Which models answer with the saved key? Prints OK or the error per model; never prints the key.
import { BedrockClient, MODELS, OpenAiClient, apiKey, bedrockAuth } from "../src/ai/llm.js";

const REQ = {
  system: "Extract the colour.",
  user: "kaala chashma chahiye",
  schemaName: "colour",
  schema: { type: "object", properties: { color: { type: "string" } }, required: ["color"], additionalProperties: false },
  maxTokens: 50,
};

const BEDROCK = (process.env.MODELS ?? [
  "us.amazon.nova-micro-v1:0", "us.amazon.nova-lite-v1:0", "us.amazon.nova-pro-v1:0",
  "us.anthropic.claude-haiku-4-5-20251001-v1:0", "us.anthropic.claude-sonnet-4-5-20250929-v1:0",
  // in-region ids: the "us." profiles above may route to other regions, which a region-only policy can deny
  "amazon.nova-micro-v1:0", "amazon.nova-lite-v1:0", "amazon.nova-pro-v1:0",
  "anthropic.claude-3-5-haiku-20241022-v1:0", "anthropic.claude-3-haiku-20240307-v1:0",
].join(",")).split(",");

async function tryModel(name: string, client: { json: OpenAiClient["json"] }) {
  MODELS.small = name;
  try {
    const r = await client.json({ ...REQ, tier: "small" });
    console.log(`OK    ${name}  ${r.ms} ms  ${JSON.stringify(r.json)}`);
  } catch (e) {
    console.log(`FAIL  ${name}  ${(e as Error).message}`);
  }
}

/** Model ids this key may call (inference profiles + in-region models), filtered to the families we use. */
async function discover(bearer: string): Promise<string[]> {
  const ids: string[] = [];
  for (const path of ["inference-profiles?maxResults=1000", "foundation-models"]) {
    const res = await fetch(`https://bedrock.us-east-1.amazonaws.com/${path}`, { headers: { authorization: `Bearer ${bearer}` } });
    if (!res.ok) { console.log(`  list ${path.split("?")[0]}: HTTP ${res.status}`); continue; }
    const b = (await res.json()) as { inferenceProfileSummaries?: { inferenceProfileId: string }[]; modelSummaries?: { modelId: string }[] };
    ids.push(...(b.inferenceProfileSummaries ?? []).map((p) => p.inferenceProfileId), ...(b.modelSummaries ?? []).map((m) => m.modelId));
  }
  return ids.filter((id) => /haiku|sonnet|nova-(micro|lite|pro)|luna/i.test(id));
}

const aws = bedrockAuth();
if (aws) {
  console.log(`Bedrock (${"bearer" in aws ? "API key" : "access keys"}):`);
  const found = "bearer" in aws && !process.env.MODELS ? await discover(aws.bearer) : [];
  if (found.length) console.log(`  found ${found.length}: ${found.join(", ")}`);
  for (const m of [...new Set([...found, ...BEDROCK])]) await tryModel(m, new BedrockClient(aws));
}
const key = apiKey();
if (key) {
  console.log("OpenAI:");
  for (const m of ["gpt-4o-mini", "gpt-4o"]) await tryModel(m, new OpenAiClient(key));
}
if (!aws && !key) console.log("No key saved yet in ~/.config/vision-hack/env");
