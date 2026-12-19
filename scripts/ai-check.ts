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

const aws = bedrockAuth();
if (aws) {
  console.log(`Bedrock (${"bearer" in aws ? "API key" : "access keys"}):`);
  for (const m of BEDROCK) await tryModel(m, new BedrockClient(aws));
}
const key = apiKey();
if (key) {
  console.log("OpenAI:");
  for (const m of ["gpt-4o-mini", "gpt-4o"]) await tryModel(m, new OpenAiClient(key));
}
if (!aws && !key) console.log("No key saved yet in ~/.config/vision-hack/env");
