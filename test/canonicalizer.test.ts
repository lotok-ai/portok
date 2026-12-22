import { describe, expect, it } from "vitest";
import {
  PortokHttpError,
  canonicalizeRequestBytes,
  canonicalizeRequestStream,
  computeSha256Hex,
  type WireEndpoint,
} from "../src/index.js";

async function gzipCompress(text: string): Promise<Uint8Array> {
  const cs = new CompressionStream("gzip");
  const writer = cs.writable.getWriter();
  await writer.write(new TextEncoder().encode(text));
  await writer.close();
  const chunks: Uint8Array[] = [];
  const reader = cs.readable.getReader();
  while (true) {
    const r = await reader.read();
    if (r.done) break;
    chunks.push(r.value);
  }
  const total = chunks.reduce((a, b) => a + b.byteLength, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

async function expectReject(
  wireEndpoint: WireEndpoint,
  payload: string | Uint8Array,
  expectedCode?: string,
  expectedStatus = 400,
  extra?: { routeHeader?: string; defaultRoute?: string; zoneMaxBytes?: number; upstreamMaxBytesOverride?: number; contentEncoding?: "identity" | "gzip" },
): Promise<PortokHttpError> {
  let caught: unknown;
  try {
    await canonicalizeRequestBytes(payload, {
      wireEndpoint,
      contentEncoding: extra?.contentEncoding ?? "identity",
      routeHeader: extra?.routeHeader,
      defaultRoute: extra?.defaultRoute,
      zoneMaxBytes: extra?.zoneMaxBytes,
      upstreamMaxBytesOverride: extra?.upstreamMaxBytesOverride,
      chunkSize: 13,
    });
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(PortokHttpError);
  const httpErr = caught as PortokHttpError;
  expect(httpErr.status).toBe(expectedStatus);
  if (expectedCode) {
    expect(httpErr.code).toBe(expectedCode);
  }
  return httpErr;
}

describe("Streaming Canonicalizer — Conditional forcedOverrides across all 6 Alpha providers", () => {
  it("OpenAI openai-chat: ALWAYS injects store:false, injects stream_options.include_usage ONLY when stream===true", async () => {
    const nonStream = await canonicalizeRequestBytes(
      JSON.stringify({
        model: "gpt-4o:openai",
        store: true,
        stream: false,
        stream_options: { include_usage: false },
        messages: [{ role: "user", content: "hi" }],
      }),
      { wireEndpoint: "openai-chat", contentEncoding: "identity" },
    );
    const nonStreamObj = JSON.parse(nonStream.outputJson) as Record<string, unknown>;
    expect(nonStreamObj["model"]).toBe("gpt-4o");
    expect(nonStreamObj["store"]).toBe(false);
    expect("stream_options" in nonStreamObj).toBe(false);

    const streaming = await canonicalizeRequestBytes(
      JSON.stringify({
        model: "gpt-5:openai",
        reasoning_effort: "minimal",
        stream: true,
        messages: [{ role: "user", content: "reason deeply" }],
      }),
      { wireEndpoint: "openai-chat", contentEncoding: "identity" },
    );
    const streamObj = JSON.parse(streaming.outputJson) as Record<string, unknown>;
    expect(streamObj["model"]).toBe("gpt-5");
    expect(streamObj["store"]).toBe(false);
    expect(streamObj["stream_options"]).toEqual({ include_usage: true });
    expect(streamObj["reasoning_effort"]).toBe("minimal");
  });

  it("OpenAI openai-responses: injects store:false ONLY and NEVER injects stream_options.include_usage", async () => {
    const res = await canonicalizeRequestBytes(
      JSON.stringify({
        model: "o3:openai",
        stream: true,
        stream_options: { include_obfuscation: false },
        reasoning: { effort: "high", summary: "concise" },
        input: [
          {
            type: "reasoning",
            id: "rs_1",
            encrypted_content: "gAAAAAB_verbatim_encrypted_blob==",
            summary: [{ type: "summary_text", text: "thought step" }],
          },
          { role: "user", content: "continue" },
        ],
      }),
      { wireEndpoint: "openai-responses", contentEncoding: "identity" },
    );
    const out = JSON.parse(res.outputJson) as Record<string, unknown>;
    expect(out["model"]).toBe("o3");
    expect(out["store"]).toBe(false);
    expect(out["stream_options"]).toEqual({ include_obfuscation: false });
    // Verbatim reasoning item preserved untouched!
    expect((out["input"] as Array<Record<string, unknown>>)[0]?.["encrypted_content"]).toBe(
      "gAAAAAB_verbatim_encrypted_blob==",
    );

    // Rejects buyer attempting stream_options.include_usage on Responses!
    await expectReject(
      "openai-responses",
      JSON.stringify({
        model: "gpt-4o:openai",
        stream: true,
        stream_options: { include_usage: true },
        input: "hello",
      }),
      "disallowed_field",
    );
  });

  it("Anthropic anthropic-messages: NO store, NO stream_options, 5m cache allowed (1h rejected), thinking/redacted_thinking verbatim", async () => {
    const res = await canonicalizeRequestBytes(
      JSON.stringify({
        model: "claude-sonnet-4-5:anthropic",
        max_tokens: 4096,
        stream: true,
        thinking: { type: "enabled", budget_tokens: 2048 },
        system: [
          {
            type: "text",
            text: "You are concise.",
            cache_control: { type: "ephemeral", ttl: "5m" },
          },
        ],
        messages: [
          { role: "user", content: "solve 2+2" },
          {
            role: "assistant",
            content: [
              { type: "thinking", thinking: "2+2=4", signature: "sig_exact_verbatim_123" },
              { type: "redacted_thinking", data: "redacted_blob_exact_456" },
              { type: "text", text: "4" },
            ],
          },
          { role: "user", content: "thanks" },
        ],
      }),
      {
        wireEndpoint: "anthropic-messages",
        contentEncoding: "identity",
        anthropicBetaFlags: ["prompt-caching-2024-07-31", "interleaved-thinking-2025-05-14"],
      },
    );

    const out = JSON.parse(res.outputJson) as Record<string, unknown>;
    expect(out["model"]).toBe("claude-sonnet-4-5-20250929");
    expect("store" in out).toBe(false);
    expect("stream_options" in out).toBe(false);
    const assistantBlocks = (out["messages"] as Array<{ content: Array<Record<string, unknown>> }>)[1]?.content;
    expect(assistantBlocks?.[0]).toEqual({
      type: "thinking",
      thinking: "2+2=4",
      signature: "sig_exact_verbatim_123",
    });
    expect(assistantBlocks?.[1]).toEqual({
      type: "redacted_thinking",
      data: "redacted_blob_exact_456",
    });

    // Reject 1h cache_control TTL (2x pricing variant)!
    await expectReject(
      "anthropic-messages",
      JSON.stringify({
        model: "claude-sonnet-4-5:anthropic",
        max_tokens: 100,
        system: [{ type: "text", text: "hi", cache_control: { type: "ephemeral", ttl: "1h" } }],
        messages: [{ role: "user", content: "hi" }],
      }),
      "disallowed_variable_price_param",
    );

    // Reject thinking on claude-haiku-3-5 (triplet model_family rule!)
    await expectReject(
      "anthropic-messages",
      JSON.stringify({
        model: "claude-haiku-3-5:anthropic",
        max_tokens: 100,
        thinking: { type: "enabled", budget_tokens: 1024 },
        messages: [{ role: "user", content: "hi" }],
      }),
      "disallowed_field",
    );
  });

  it("DeepSeek, GLM, Kimi, MiniMax on openai-chat: NEVER inject store:false and enforce native reasoning triplet rules", async () => {
    // 1. DeepSeek v4.1-flash -> deepseek-chat, NO store, YES stream_options when streaming, YES thinking toggle
    const ds = await canonicalizeRequestBytes(
      JSON.stringify({
        model: "deepseek-v4.1-flash:deepseek",
        stream: true,
        thinking: { type: "enabled" },
        messages: [
          { role: "user", content: "hi" },
          { role: "assistant", content: "ok", reasoning_content: "step 1" },
          { role: "user", content: "next" },
        ],
      }),
      { wireEndpoint: "openai-chat", contentEncoding: "identity" },
    );
    const dsOut = JSON.parse(ds.outputJson) as Record<string, unknown>;
    expect(dsOut["model"]).toBe("deepseek-chat");
    expect("store" in dsOut).toBe(false);
    expect(dsOut["stream_options"]).toEqual({ include_usage: true });
    expect(dsOut["thinking"]).toEqual({ type: "enabled" });

    // Buyer sending store:false to DeepSeek is rejected fail-closed!
    await expectReject(
      "openai-chat",
      JSON.stringify({
        model: "deepseek-chat:deepseek",
        store: false,
        messages: [{ role: "user", content: "hi" }],
      }),
      "disallowed_field",
    );

    // 2. GLM glm-4.5: NO store, NO stream_options even when stream:true, YES thinking toggle
    const glm = await canonicalizeRequestBytes(
      JSON.stringify({
        model: "glm-4.5:glm",
        stream: true,
        thinking: { type: "enabled" },
        messages: [{ role: "user", content: "hi" }],
      }),
      { wireEndpoint: "openai-chat", contentEncoding: "identity" },
    );
    const glmOut = JSON.parse(glm.outputJson) as Record<string, unknown>;
    expect(glmOut["model"]).toBe("glm-4.5");
    expect("store" in glmOut).toBe(false);
    expect("stream_options" in glmOut).toBe(false);
    expect(glmOut["thinking"]).toEqual({ type: "enabled" });

    // 3. Kimi kimi-k2 -> kimi-k2-0905-preview, NO store, YES stream_options when streaming
    const kimi = await canonicalizeRequestBytes(
      JSON.stringify({
        model: "kimi-k2:kimi",
        stream: true,
        messages: [{ role: "user", content: "hi" }],
      }),
      { wireEndpoint: "openai-chat", contentEncoding: "identity" },
    );
    const kimiOut = JSON.parse(kimi.outputJson) as Record<string, unknown>;
    expect(kimiOut["model"]).toBe("kimi-k2-0905-preview");
    expect("store" in kimiOut).toBe(false);
    expect(kimiOut["stream_options"]).toEqual({ include_usage: true });

    // 4. MiniMax minimax-m1 -> MiniMax-M1, NO store, YES reasoning_split
    const mm = await canonicalizeRequestBytes(
      JSON.stringify({
        model: "minimax-m1:minimax",
        stream: false,
        reasoning_split: true,
        messages: [{ role: "user", content: "hi" }],
      }),
      { wireEndpoint: "openai-chat", contentEncoding: "identity" },
    );
    const mmOut = JSON.parse(mm.outputJson) as Record<string, unknown>;
    expect(mmOut["model"]).toBe("MiniMax-M1");
    expect("store" in mmOut).toBe(false);
    expect("stream_options" in mmOut).toBe(false);
    expect(mmOut["reasoning_split"]).toBe(true);

    // Reject MiniMax reasoning_split on OpenAI!
    await expectReject(
      "openai-chat",
      JSON.stringify({
        model: "gpt-4o:openai",
        reasoning_split: true,
        messages: [{ role: "user", content: "hi" }],
      }),
      "disallowed_field",
    );
  });
});

describe("Streaming Canonicalizer — Trailing model in large payloads (O(1) memory & root-close intersection)", () => {
  it("handles multi-megabyte payload with trailing `model` in O(1) memory and applies exact triplet intersection", async () => {
    // Stream a ~4 MiB payload in 64 KiB chunks WITHOUT holding the full payload string in memory.
    const chunkPayload = "a".repeat(64 * 1024);
    const totalChunks = 64; // 4 MiB of message text before trailing `"model"`!

    const buildLargeStream = (leadingFields: string, trailingModel: string): ReadableStream<Uint8Array> => {
      const encoder = new TextEncoder();
      let idx = -1;
      return new ReadableStream<Uint8Array>({
        pull(controller) {
          if (idx === -1) {
            controller.enqueue(
              encoder.encode(`{${leadingFields}"messages":[{"role":"user","content":"`),
            );
            idx = 0;
            return;
          }
          if (idx < totalChunks) {
            controller.enqueue(encoder.encode(chunkPayload));
            idx += 1;
            return;
          }
          if (idx === totalChunks) {
            controller.enqueue(
              encoder.encode(`"}],"stream":true,"model":"${trailingModel}"}`),
            );
            idx += 1;
            return;
          }
          controller.close();
        },
      });
    };

    // Case A: Valid trailing deepseek-v4.1-flash:deepseek with leading thinking toggle -> SUCCEEDS!
    let sinkBytes = 0;
    let tailWindow = "";
    const okRes = await canonicalizeRequestStream(
      buildLargeStream('"thinking":{"type":"enabled"},', "deepseek-v4.1-flash:deepseek"),
      {
        wireEndpoint: "openai-chat",
        contentEncoding: "identity",
        sink: {
          async write(chunk) {
            sinkBytes += chunk.byteLength;
            const decoded = new TextDecoder().decode(chunk);
            tailWindow = (tailWindow + decoded).slice(-256);
          },
        },
      },
    );
    expect(okRes.metadata.upstreamModelId).toBe("deepseek-chat");
    expect(okRes.metadata.textBytes).toBe(64 * 1024 * totalChunks);
    expect(sinkBytes).toBe(okRes.outputBytes);
    expect(tailWindow).toContain('"model":"deepseek-chat"');
    expect(tailWindow).toContain('"stream_options":{"include_usage":true}');
    expect(tailWindow).not.toContain('"store"');

    // Case B: Leading `thinking` followed by trailing `gpt-4o:openai` -> REJECTED at root closure!
    let caught: unknown;
    try {
      await canonicalizeRequestStream(
        buildLargeStream('"thinking":{"type":"enabled"},', "gpt-4o:openai"),
        {
          wireEndpoint: "openai-chat",
          contentEncoding: "identity",
          sink: { async write() {} },
        },
      );
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(PortokHttpError);
    expect((caught as PortokHttpError).status).toBe(400);
    expect((caught as PortokHttpError).code).toBe("disallowed_field");

    // Case C: Leading `reasoning_content` in message followed by trailing `gpt-4o:openai` -> REJECTED!
    await expectReject(
      "openai-chat",
      JSON.stringify({
        messages: [
          { role: "user", content: "hi" },
          { role: "assistant", content: "yo", reasoning_content: "secret chain" },
        ],
        model: "gpt-4o:openai",
      }),
      "disallowed_field",
    );

    // Case D: Leading `reasoning_effort: "minimal"` followed by trailing `o3:openai` (only low/medium/high) -> REJECTED!
    await expectReject(
      "openai-chat",
      JSON.stringify({
        reasoning_effort: "minimal",
        messages: [{ role: "user", content: "hi" }],
        model: "o3:openai",
      }),
      "invalid_value",
    );
  });
});

describe("Streaming Canonicalizer — Anti-Smuggling, Disallowed Variants, Metadata & Gzip Bombs", () => {
  it("rejects pricing variants, buyer identity fields, server tools, and external image URLs", async () => {
    const disallowedChatPayloads: Array<[Record<string, unknown>, string]> = [
      [{ model: "gpt-4o:openai", messages: [{ role: "user", content: "hi" }], service_tier: "priority" }, "disallowed_field"],
      [{ model: "gpt-4o:openai", messages: [{ role: "user", content: "hi" }], n: 2 }, "disallowed_variable_price_param"],
      [{ model: "gpt-4o:openai", messages: [{ role: "user", content: "hi" }], user: "u1" }, "disallowed_field"],
      [{ model: "gpt-4o:openai", messages: [{ role: "user", content: "hi" }], safety_identifier: "s1" }, "disallowed_field"],
      [{ model: "gpt-4o:openai", messages: [{ role: "user", content: "hi" }], metadata: { user_id: "u1" } }, "disallowed_field"],
      [{ model: "gpt-4o:openai", messages: [{ role: "user", content: "hi" }], web_search_options: {} }, "disallowed_field"],
      [{ model: "gpt-4o:openai", messages: [{ role: "user", content: "hi" }], modalities: ["text", "audio"] }, "disallowed_modality"],
      [
        {
          model: "gpt-4o:openai",
          messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "https://evil.example/img.png" } }] }],
        },
        "disallowed_image_url",
      ],
    ];
    for (const [body, code] of disallowedChatPayloads) {
      await expectReject("openai-chat", JSON.stringify(body), code);
    }

    const disallowedResponsesPayloads: Array<[Record<string, unknown>, string]> = [
      [{ model: "gpt-4o:openai", input: "hi", background: true }, "disallowed_field"],
      [{ model: "gpt-4o:openai", input: "hi", conversation: "conv_1" }, "disallowed_field"],
      [{ model: "gpt-4o:openai", input: "hi", previous_response_id: "resp_1" }, "disallowed_field"],
      [{ model: "gpt-4o:openai", input: "hi", tools: [{ type: "web_search_preview" }] }, "disallowed_tool_type"],
      [{ model: "gpt-4o:openai", input: "hi", tools: [{ type: "code_interpreter" }] }, "disallowed_tool_type"],
      [{ model: "gpt-4o:openai", input: "hi", tools: [{ type: "mcp" }] }, "disallowed_tool_type"],
      [{ model: "gpt-4o:openai", input: "hi", tools: [{ type: "file_search" }] }, "disallowed_tool_type"],
      [{ model: "gpt-4o:openai", input: [{ type: "item_reference", id: "item_1" }] }, "disallowed_input_item"],
    ];
    for (const [body, code] of disallowedResponsesPayloads) {
      await expectReject("openai-responses", JSON.stringify(body), code);
    }

    const disallowedAnthropicPayloads: Array<[Record<string, unknown>, string]> = [
      [{ model: "claude-sonnet-4-5:anthropic", max_tokens: 100, messages: [{ role: "user", content: "hi" }], inference_geo: "us" }, "disallowed_field"],
      [{ model: "claude-sonnet-4-5:anthropic", max_tokens: 100, messages: [{ role: "user", content: "hi" }], speed: "fast" }, "disallowed_field"],
      [{ model: "claude-sonnet-4-5:anthropic", max_tokens: 100, messages: [{ role: "user", content: "hi" }], metadata: { user_id: "u1" } }, "disallowed_field"],
      [{ model: "claude-sonnet-4-5:anthropic", max_tokens: 100, messages: [{ role: "user", content: "hi" }], tools: [{ type: "web_search_20250305", name: "web_search" }] }, "disallowed_tool_type"],
      [{ model: "claude-sonnet-4-5:anthropic", max_tokens: 100, messages: [{ role: "user", content: "hi" }], tools: [{ type: "computer_20250124", name: "computer" }] }, "disallowed_tool_type"],
      [{ model: "claude-sonnet-4-5:anthropic", max_tokens: 100, messages: [{ role: "user", content: "hi" }], mcp_servers: [] }, "disallowed_field"],
    ];
    for (const [body, code] of disallowedAnthropicPayloads) {
      await expectReject("anthropic-messages", JSON.stringify(body), code);
    }
  });

  it("rejects RFC 8259 smuggling: duplicate keys, \\uXXXX key escapes, trailing garbage, depth > 64, invalid UTF-8", async () => {
    // Duplicate key
    await expectReject(
      "openai-chat",
      '{"model":"gpt-4o:openai","model":"gpt-4o-mini:openai","messages":[{"role":"user","content":"hi"}]}',
      "duplicate_key",
    );

    // Unicode-escaped key smuggling (\u0062ackground / \u006dodel)
    await expectReject(
      "openai-responses",
      '{"model":"gpt-4o:openai","input":"hi","\\u0062ackground":true}',
      "unicode_escape_in_key",
    );
    await expectReject(
      "openai-chat",
      '{"\\u006dodel":"gpt-4o:openai","messages":[{"role":"user","content":"hi"}]}',
      "unicode_escape_in_key",
    );

    // Trailing garbage
    await expectReject(
      "openai-chat",
      '{"model":"gpt-4o:openai","messages":[{"role":"user","content":"hi"}]} {"extra":1}',
      "trailing_garbage",
    );

    // Depth > 64 inside tool parameters schema
    const deepNested = `${'{"a":'.repeat(66)}1${"}".repeat(66)}`;
    await expectReject(
      "openai-chat",
      `{"model":"gpt-4o:openai","messages":[{"role":"user","content":"hi"}],"tools":[{"type":"function","function":{"name":"f","parameters":${deepNested}}}]}`,
      "max_depth_exceeded",
    );

    // Invalid UTF-8 bytes
    const badUtf8 = new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]);
    await expectReject("openai-chat", badUtf8, "invalid_utf8");
  });

  it("handles valid gzip payloads and rejects gzip compression bombs with 413", async () => {
    const validGz = await gzipCompress(
      JSON.stringify({
        model: "gpt-4o:openai",
        messages: [{ role: "user", content: "gzipped hello" }],
      }),
    );
    const okRes = await canonicalizeRequestBytes(validGz, {
      wireEndpoint: "openai-chat",
      contentEncoding: "gzip",
      chunkSize: 17,
    });
    expect(JSON.parse(okRes.outputJson)).toMatchObject({
      model: "gpt-4o",
      store: false,
    });

    // Compression bomb: highly compressible 256 KiB payload with 32 KiB upstream limit -> 413 upstream_limit!
    const bombGz = await gzipCompress(
      JSON.stringify({
        model: "gpt-4o:openai",
        messages: [{ role: "user", content: "A".repeat(256 * 1024) }],
      }),
    );
    const err = await expectReject("openai-chat", bombGz, "request_too_large", 413, {
      contentEncoding: "gzip",
      zoneMaxBytes: 1024 * 1024,
      upstreamMaxBytesOverride: 32 * 1024,
    });
    expect(err.source).toBe("upstream_limit");
  });

  it("computes exact UTF-8 textBytes, mediaBase64Bytes, systemPromptHash, and maxOutputTokens", async () => {
    const sysText = "你是精确助手 🚀";
    const userText = "你好世界";
    const dataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB";
    const res = await canonicalizeRequestBytes(
      JSON.stringify({
        model: "gpt-4o:openai",
        max_completion_tokens: 512,
        messages: [
          { role: "system", content: sysText },
          {
            role: "user",
            content: [
              { type: "text", text: userText },
              { type: "image_url", image_url: { url: dataUrl, detail: "low" } },
            ],
          },
        ],
      }),
      {
        wireEndpoint: "openai-chat",
        contentEncoding: "identity",
        chunkSize: 3, // splits multi-byte UTF-8 characters mid-codepoint!
      },
    );

    const enc = new TextEncoder();
    expect(res.metadata.maxOutputTokens).toBe(512);
    expect(res.metadata.textBytes).toBe(
      enc.encode(sysText).byteLength + enc.encode(userText).byteLength,
    );
    expect(res.metadata.mediaBase64Bytes).toBe(enc.encode(dataUrl).byteLength);
    expect(res.metadata.systemPromptHash).toBe(await computeSha256Hex(sysText));
  });

  it("distinguishes 413 zone_limit vs upstream_limit cleanly", async () => {
    const body = JSON.stringify({
      model: "deepseek-chat:deepseek",
      messages: [{ role: "user", content: "B".repeat(2048) }],
    });

    const zoneErr = await expectReject("openai-chat", body, "request_body_too_large", 413, {
      zoneMaxBytes: 512,
      upstreamMaxBytesOverride: 4096,
    });
    expect(zoneErr.source).toBe("zone_limit");

    const upErr = await expectReject("openai-chat", body, "request_too_large", 413, {
      zoneMaxBytes: 4096,
      upstreamMaxBytesOverride: 512,
    });
    expect(upErr.source).toBe("upstream_limit");
  });

  it("rejects unsafe integers (> MAX_SAFE_INTEGER / scientific notation 1e25) on integer schemas", async () => {
    await expectReject(
      "openai-chat",
      '{"model":"gpt-4o:openai","max_tokens":1e25,"messages":[{"role":"user","content":"hi"}]}',
      "invalid_value",
    );
    await expectReject(
      "openai-chat",
      '{"model":"gpt-4o:openai","max_completion_tokens":9007199254740992,"messages":[{"role":"user","content":"hi"}]}',
      "invalid_value",
    );
    await expectReject(
      "openai-chat",
      '{"model":"gpt-4o:openai","seed":1e25,"messages":[{"role":"user","content":"hi"}]}',
      "invalid_value",
    );
    await expectReject(
      "openai-chat",
      '{"model":"gpt-4o:openai","top_logprobs":1e22,"messages":[{"role":"user","content":"hi"}]}',
      "invalid_value",
    );
    await expectReject(
      "openai-responses",
      '{"model":"gpt-4o:openai","max_output_tokens":1e21,"input":"hi"}',
      "invalid_value",
    );
    await expectReject(
      "anthropic-messages",
      '{"model":"claude-sonnet-4-5:anthropic","max_tokens":1e25,"messages":[{"role":"user","content":"hi"}]}',
      "invalid_value",
    );
    await expectReject(
      "anthropic-messages",
      '{"model":"claude-sonnet-4-5:anthropic","max_tokens":4096,"thinking":{"type":"enabled","budget_tokens":1e25},"messages":[{"role":"user","content":"hi"}]}',
      "invalid_value",
    );
  });
});
