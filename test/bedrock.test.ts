import { afterEach, describe, expect, it, vi } from "vitest";
import { BedrockClient } from "../src/ai/llm.js";

const REQ = { tier: "small" as const, system: "read it", user: "black frames", schemaName: "intent", schema: { type: "object" }, maxTokens: 100 };

afterEach(() => vi.unstubAllGlobals());

describe("Bedrock client", () => {
  it("forces one tool call with our schema and returns its input as the JSON", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      output: { message: { content: [{ toolUse: { name: "intent", input: { colors: ["black"] } } }] } },
      usage: { inputTokens: 1000, outputTokens: 100 },
    })));
    vi.stubGlobal("fetch", fetchMock);
    const r = await new BedrockClient({ bearer: "test-key" }, "us-east-1").json(REQ);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/^https:\/\/bedrock-runtime\.us-east-1\.amazonaws\.com\/model\/.+\/converse$/);
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer test-key");
    const body = JSON.parse(String(init.body));
    expect(body.toolConfig.toolChoice).toEqual({ tool: { name: "intent" } });
    expect(body.toolConfig.tools[0].toolSpec.inputSchema.json).toEqual({ type: "object" });
    expect(r.json).toEqual({ colors: ["black"] });
    expect(r.inputTokens).toBe(1000);
  });

  it("fails loudly (so the rules take over) when the model gives no structured answer", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ output: { message: { content: [{ text: "hi" }] } } }))));
    await expect(new BedrockClient({ bearer: "k" }).json(REQ)).rejects.toThrow(/no structured answer/);
  });

  it("reports HTTP errors without the key", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("denied", { status: 403 })));
    await expect(new BedrockClient({ bearer: "secret-key" }).json(REQ)).rejects.toThrow(/^model call failed: HTTP 403$/);
  });
});
