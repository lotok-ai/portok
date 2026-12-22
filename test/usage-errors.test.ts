import { describe, expect, it } from "vitest";
import {
  classifyVendorError,
  createOnceFinalizer,
  createSseUsageExtractorTransform,
  extractUsageFromJsonResponse,
  type ExtractedUsage,
  type WireEndpoint,
} from "../src/index.js";

async function runSseThroughExtractor(
  wireEndpoint: WireEndpoint,
  sseText: string,
  chunkSize: number,
): Promise<{ passthrough: string; usage: ExtractedUsage | null; finalizedCount: number }> {
  const rawBytes = new TextEncoder().encode(sseText);
  let finalizedUsage: ExtractedUsage | null = null;
  let finalizedCount = 0;

  const handle = createSseUsageExtractorTransform(wireEndpoint, (res) => {
    finalizedUsage = res.usage;
    finalizedCount += 1;
  });

  const source = new ReadableStream<Uint8Array>({
    start(ctrl) {
      for (let i = 0; i < rawBytes.byteLength; i += chunkSize) {
        ctrl.enqueue(rawBytes.subarray(i, Math.min(i + chunkSize, rawBytes.byteLength)));
      }
      ctrl.close();
    },
  });

  const reader = source.pipeThrough(handle.transform).getReader();
  const outChunks: Uint8Array[] = [];
  while (true) {
    const r = await reader.read();
    if (r.done) break;
    outChunks.push(r.value);
  }
  const total = outChunks.reduce((a, b) => a + b.byteLength, 0);
  const merged = new Uint8Array(total);
  let pos = 0;
  for (const c of outChunks) {
    merged.set(c, pos);
    pos += c.byteLength;
  }

  return {
    passthrough: new TextDecoder().decode(merged),
    usage: finalizedUsage,
    finalizedCount,
  };
}

describe("Streaming & JSON Usage Extractor", () => {
  it("extracts OpenAI Chat SSE usage (including cached & reasoning tokens) with byte-exact passthrough across 3-byte chunks", async () => {
    const sse = [
      'data: {"id":"chatcmpl-1","choices":[{"delta":{"content":"你好 🚀"}}]}\n\n',
      'data: {"id":"chatcmpl-1","choices":[],"usage":{"prompt_tokens":1000,"completion_tokens":250,"total_tokens":1250,"prompt_tokens_details":{"cached_tokens":400},"completion_tokens_details":{"reasoning_tokens":120}}}\n\n',
      "data: [DONE]\n\n",
    ].join("");

    const res = await runSseThroughExtractor("openai-chat", sse, 3);
    expect(res.passthrough).toBe(sse);
    expect(res.finalizedCount).toBe(1);
    expect(res.usage).toEqual({
      inputTokens: 1000,
      outputTokens: 250,
      reasoningTokens: 120,
      cacheReadInputTokens: 400,
      cacheCreationInputTokens: 0,
      totalTokens: 1250,
      source: "sse",
      complete: true,
    });
  });

  it("extracts DeepSeek Chat SSE prompt_cache_hit_tokens & JSON usage", () => {
    const jsonRes = extractUsageFromJsonResponse(
      "openai-chat",
      JSON.stringify({
        id: "ds-1",
        usage: {
          prompt_tokens: 500,
          completion_tokens: 80,
          prompt_cache_hit_tokens: 320,
          prompt_cache_miss_tokens: 180,
          completion_tokens_details: { reasoning_tokens: 45 },
        },
      }),
    );
    expect(jsonRes).toEqual({
      inputTokens: 500,
      outputTokens: 80,
      reasoningTokens: 45,
      cacheReadInputTokens: 320,
      cacheCreationInputTokens: 0,
      totalTokens: 580,
      source: "json",
      complete: true,
    });
  });

  it("extracts OpenAI Responses SSE usage from response.completed and JSON response", async () => {
    const sse = [
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"hello"}\n\n',
      'event: response.completed\ndata: {"type":"response.completed","response":{"id":"resp_1","usage":{"input_tokens":300,"output_tokens":90,"total_tokens":390,"input_tokens_details":{"cached_tokens":100},"output_tokens_details":{"reasoning_tokens":30}}}}\n\n',
    ].join("");

    const res = await runSseThroughExtractor("openai-responses", sse, 7);
    expect(res.passthrough).toBe(sse);
    expect(res.usage).toEqual({
      inputTokens: 300,
      outputTokens: 90,
      reasoningTokens: 30,
      cacheReadInputTokens: 100,
      cacheCreationInputTokens: 0,
      totalTokens: 390,
      source: "sse",
      complete: true,
    });

    const jsonUsage = extractUsageFromJsonResponse(
      "openai-responses",
      JSON.stringify({
        id: "resp_2",
        usage: {
          input_tokens: 42,
          output_tokens: 18,
          input_tokens_details: { cached_tokens: 10 },
          output_tokens_details: { reasoning_tokens: 5 },
        },
      }),
    );
    expect(jsonUsage?.inputTokens).toBe(42);
    expect(jsonUsage?.outputTokens).toBe(18);
    expect(jsonUsage?.cacheReadInputTokens).toBe(10);
    expect(jsonUsage?.reasoningTokens).toBe(5);
  });

  it("extracts Anthropic Messages SSE usage by merging message_start + message_delta + message_stop", async () => {
    const sse = [
      'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","usage":{"input_tokens":800,"output_tokens":1,"cache_creation_input_tokens":200,"cache_read_input_tokens":500}}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Answer"}}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":145}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ].join("");

    const res = await runSseThroughExtractor("anthropic-messages", sse, 11);
    expect(res.passthrough).toBe(sse);
    expect(res.usage).toEqual({
      inputTokens: 800,
      outputTokens: 145,
      reasoningTokens: 0,
      cacheReadInputTokens: 500,
      cacheCreationInputTokens: 200,
      totalTokens: 1645,
      source: "sse",
      complete: true,
    });

    const jsonUsage = extractUsageFromJsonResponse(
      "anthropic-messages",
      JSON.stringify({
        id: "msg_2",
        usage: {
          input_tokens: 100,
          output_tokens: 50,
          cache_creation_input_tokens: 25,
          cache_read_input_tokens: 75,
        },
      }),
    );
    expect(jsonUsage).toEqual({
      inputTokens: 100,
      outputTokens: 50,
      reasoningTokens: 0,
      cacheReadInputTokens: 75,
      cacheCreationInputTokens: 25,
      totalTokens: 250,
      source: "json",
      complete: true,
    });
  });

  it("drops oversized SSE data lines (>256 KiB) without OOM while forwarding raw bytes untouched", async () => {
    const giant = "x".repeat(300_000);
    const sse = [
      `data: {"choices":[{"delta":{"content":"${giant}"}}]}\n\n`,
      'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":20}}\n\n',
      "data: [DONE]\n\n",
    ].join("");
    const res = await runSseThroughExtractor("openai-chat", sse, 4096);
    expect(res.passthrough.length).toBe(sse.length);
    expect(res.usage?.inputTokens).toBe(10);
    expect(res.usage?.outputTokens).toBe(20);
  });

  it("invokes onFinalize exactly once on client cancel and createOnceFinalizer guards multiple calls", async () => {
    let reasonSeen: string | null = null;
    let calls = 0;
    const handle = createSseUsageExtractorTransform("anthropic-messages", (r) => {
      reasonSeen = r.reason;
      calls += 1;
    });

    const source = new ReadableStream<Uint8Array>({
      start(ctrl) {
        ctrl.enqueue(
          new TextEncoder().encode(
            'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":50,"output_tokens":1}}}\n\n',
          ),
        );
      },
    });
    const reader = source.pipeThrough(handle.transform).getReader();
    await reader.read();
    await reader.cancel("client_aborted");
    expect(reasonSeen).toBe("cancel");
    expect(calls).toBe(1);
    expect(handle.getUsage()?.inputTokens).toBe(50);

    let onceCalls = 0;
    const once = createOnceFinalizer((x: number) => {
      onceCalls += 1;
      return x * 2;
    });
    expect(once(5)).toBe(10);
    expect(once(99)).toBeUndefined();
    expect(onceCalls).toBe(1);
  });
});

describe("Vendor Error Classifier across all 6 Alpha providers", () => {
  it("classifies hard_credential_error -> triggerCircuitBreak: true across all 6 providers", () => {
    const cases: Array<Parameters<typeof classifyVendorError>[0]> = [
      {
        providerSlug: "openai",
        httpStatus: 401,
        body: JSON.stringify({ error: { code: "invalid_api_key", message: "Incorrect API key sk-1234567890abcdef" } }),
      },
      {
        providerSlug: "openai",
        httpStatus: 429,
        body: JSON.stringify({ error: { code: "insufficient_quota", type: "insufficient_quota", message: "You exceeded your current quota" } }),
      },
      {
        providerSlug: "anthropic",
        httpStatus: 400,
        body: JSON.stringify({ error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } }),
      },
      {
        providerSlug: "deepseek",
        httpStatus: 402,
        body: JSON.stringify({ error: { message: "Insufficient Balance" } }),
      },
      {
        providerSlug: "glm",
        httpStatus: 429,
        body: JSON.stringify({ error: { code: "1113", message: "Insufficient balance or no resource package." } }),
      },
      {
        providerSlug: "glm",
        httpStatus: 401,
        body: JSON.stringify({ error: { code: "1002", message: "Authorization token expired" } }),
      },
      {
        providerSlug: "kimi",
        httpStatus: 429,
        body: JSON.stringify({ error: { type: "exceeded_current_quota", message: "Exceeded quota" } }),
      },
      {
        providerSlug: "minimax",
        httpStatus: 200,
        body: JSON.stringify({ base_resp: { status_code: 1008, status_msg: "insufficient balance" } }),
      },
      {
        providerSlug: "minimax",
        httpStatus: 401,
        body: JSON.stringify({ base_resp: { status_code: 2049, status_msg: "invalid api key" } }),
      },
    ];

    for (const c of cases) {
      const res = classifyVendorError(c);
      expect(res.errorClass).toBe("hard_credential_error");
      expect(res.triggerCircuitBreak).toBe(true);
      expect(res.incrementBanBombingCounter).toBe(false);
      expect(res.sanitizedMessage).not.toContain("sk-1234567890abcdef");
    }
  });

  it("classifies safety_block -> incrementBanBombingCounter: true (never blames supplier key!)", () => {
    const cases: Array<Parameters<typeof classifyVendorError>[0]> = [
      {
        providerSlug: "openai",
        httpStatus: 400,
        body: JSON.stringify({ error: { code: "content_policy_violation", message: "Rejected by safety system" } }),
      },
      {
        providerSlug: "anthropic",
        httpStatus: 400,
        body: JSON.stringify({ error: { type: "invalid_request_error", message: "Output blocked by content filtering policy" } }),
      },
      {
        providerSlug: "deepseek",
        httpStatus: 400,
        body: JSON.stringify({ error: { code: "content_exists_risk", message: "Content Exists Risk" } }),
      },
      {
        providerSlug: "glm",
        httpStatus: 400,
        body: JSON.stringify({ error: { code: "1301", message: "System detected unsafe or sensitive content" } }),
      },
      {
        providerSlug: "kimi",
        httpStatus: 400,
        body: JSON.stringify({ error: { type: "content_filter", message: "High risk content detected" } }),
      },
      {
        providerSlug: "minimax",
        httpStatus: 400,
        body: JSON.stringify({ base_resp: { status_code: 1026, status_msg: "input sensitive content" } }),
      },
    ];

    for (const c of cases) {
      const res = classifyVendorError(c);
      expect(res.errorClass).toBe("safety_block");
      expect(res.incrementBanBombingCounter).toBe(true);
      expect(res.triggerCircuitBreak).toBe(false);
    }
  });

  it("classifies transient rate_limit vs general upstream_error accurately (including MiniMax 1002 vs GLM 1002)", () => {
    const openai429 = classifyVendorError({
      providerSlug: "openai",
      httpStatus: 429,
      body: JSON.stringify({ error: { code: "rate_limit_exceeded", message: "Too many requests" } }),
      headers: new Headers({ "retry-after": "12" }),
    });
    expect(openai429.errorClass).toBe("rate_limit");
    expect(openai429.retryable).toBe(true);
    expect(openai429.retryAfterSeconds).toBe(12);
    expect(openai429.triggerCircuitBreak).toBe(false);

    // MiniMax code 1002 = RPM rate limit (NOT auth error like GLM 1002!)
    const mm1002 = classifyVendorError({
      providerSlug: "minimax",
      httpStatus: 429,
      body: JSON.stringify({ base_resp: { status_code: 1002, status_msg: "rate limit" } }),
    });
    expect(mm1002.errorClass).toBe("rate_limit");
    expect(mm1002.triggerCircuitBreak).toBe(false);

    const anthropic529 = classifyVendorError({
      providerSlug: "anthropic",
      httpStatus: 529,
      body: JSON.stringify({ error: { type: "overloaded_error", message: "Overloaded" } }),
    });
    expect(anthropic529.errorClass).toBe("upstream_error");
    expect(anthropic529.retryable).toBe(true);

    const badReq400 = classifyVendorError({
      providerSlug: "deepseek",
      httpStatus: 400,
      body: JSON.stringify({ error: { type: "invalid_request_error", message: "Invalid temperature" } }),
    });
    expect(badReq400.errorClass).toBe("upstream_error");
    expect(badReq400.retryable).toBe(false);
  });
});
