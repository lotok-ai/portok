import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  BUNDLED_ALPHA_REGISTRY_BUNDLE,
  PortokHttpError,
  canonicalizeRequestBytes,
  resolveRoute,
  type WireEndpoint,
} from "../src/index.js";

/**
 * Independent reference oracle (`JSON.parse` + allowlist + triplet override rebuild)
 * for differential fuzzing against the streaming RFC 8259 canonicalizer.
 */
function referenceCanonicalize(
  rawJson: string,
  wireEndpoint: WireEndpoint,
): Record<string, unknown> {
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;
  const rawModel = String(parsed["model"]);
  const resolved = resolveRoute({
    wireEndpoint,
    rawModel,
    registry: BUNDLED_ALPHA_REGISTRY_BUNDLE,
  });
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (k === "model" || k === "store") continue;
    if (wireEndpoint === "openai-chat" && k === "stream_options") continue;
    out[k] = v;
  }
  out["model"] = resolved.upstreamModelId;
  if (resolved.profile.forced_overrides.store === false) {
    out["store"] = false;
  }
  if (
    resolved.profile.forced_overrides.stream_options_include_usage_when_streaming &&
    parsed["stream"] === true
  ) {
    out["stream_options"] = { include_usage: true };
  }
  return JSON.parse(JSON.stringify(out)) as Record<string, unknown>;
}

/**
 * Formats a JS object with arbitrary key permutation and RFC 8259 whitespace
 * (including putting `model` last to continuously stress trailing-`model` handling).
 */
function serializeWithCustomKeyOrder(
  obj: Record<string, unknown>,
  putModelLast: boolean,
  ws: string,
): string {
  const entries = Object.entries(obj).filter(([, v]) => v !== undefined);
  if (putModelLast) {
    entries.sort(([a], [b]) => (a === "model" ? 1 : b === "model" ? -1 : 0));
  }
  const parts = entries.map(
    ([k, v]) => `${ws}${JSON.stringify(k)}${ws}:${ws}${JSON.stringify(v)}${ws}`,
  );
  return `${ws}{${parts.join(",")}}${ws}`;
}

const chatRoutesArb = fc.constantFrom(
  "gpt-4o:openai",
  "gpt-4.1-mini:openai",
  "o3:openai",
  "gpt-5:openai",
  "deepseek-chat:deepseek",
  "deepseek-reasoner:deepseek",
  "deepseek-v4.1-flash:deepseek",
  "glm-4.5:glm",
  "glm-4.6:glm",
  "kimi-k2:kimi",
  "kimi-k2-thinking:kimi",
  "minimax-m1:minimax",
  "minimax-m2:minimax",
);

const responsesRoutesArb = fc.constantFrom(
  "gpt-4o:openai",
  "gpt-4.1:openai",
  "o3:openai",
  "o4-mini:openai",
  "gpt-5:openai",
);

const anthropicRoutesArb = fc.constantFrom(
  "claude-sonnet-4-5:anthropic",
  "claude-opus-4-1:anthropic",
  "claude-sonnet-4:anthropic",
  "claude-haiku-3-5:anthropic",
  "deepseek-reasoner:deepseek",
  "glm-4.5:glm",
  "kimi-k2-thinking:kimi",
  "minimax-m2:minimax",
);

const safeTextArb = fc.string({ minLength: 0, maxLength: 60 });
const wsArb = fc.constantFrom("", " ", "\n\t ", "\r\n  ");
const chunkSizeArb = fc.constantFrom(1, 3, 7, 19, 64, 512);

describe("RFC 8259 Differential Fuzzing (fast-check)", () => {
  it("openai-chat: streaming canonicalizer matches JSON.parse reference oracle 100%", async () => {
    await fc.assert(
      fc.asyncProperty(
        chatRoutesArb,
        safeTextArb,
        safeTextArb,
        fc.boolean(),
        fc.option(fc.integer({ min: 1, max: 4096 }), { nil: undefined }),
        fc.option(fc.double({ min: 0, max: 2, noNaN: true, noDefaultInfinity: true }), {
          nil: undefined,
        }),
        fc.boolean(),
        wsArb,
        chunkSizeArb,
        async (model, sysContent, userContent, stream, maxTokens, temperature, putModelLast, ws, chunkSize) => {
          const payload: Record<string, unknown> = {
            model,
            messages: [
              { role: "system", content: sysContent },
              { role: "user", content: userContent },
            ],
            stream,
            ...(maxTokens !== undefined ? { max_tokens: maxTokens } : {}),
            ...(temperature !== undefined ? { temperature } : {}),
          };

          // Conditionally exercise provider-specific fields permitted by each triplet
          if (model.startsWith("openai") || model.endsWith(":openai")) {
            payload["store"] = true;
            if (model.startsWith("gpt-5")) {
              payload["reasoning_effort"] = "minimal";
            } else if (model.startsWith("o3")) {
              payload["reasoning_effort"] = "medium";
            }
          } else if (model.startsWith("minimax")) {
            payload["reasoning_split"] = true;
          } else if (
            model.startsWith("glm-") ||
            model.startsWith("deepseek-reasoner") ||
            model.startsWith("deepseek-v4.1-flash") ||
            model.startsWith("kimi-k2-thinking")
          ) {
            payload["thinking"] = { type: "enabled" };
          }

          const rawJson = serializeWithCustomKeyOrder(payload, putModelLast, ws);
          const expected = referenceCanonicalize(rawJson, "openai-chat");
          const actual = await canonicalizeRequestBytes(rawJson, {
            wireEndpoint: "openai-chat",
            contentEncoding: "identity",
            chunkSize,
          });

          const parsedActual = JSON.parse(actual.outputJson) as Record<string, unknown>;
          expect(parsedActual).toEqual(expected);

          // Invariant: NEVER store on non-OpenAI providers
          if (!model.endsWith(":openai")) {
            expect("store" in parsedActual).toBe(false);
          } else {
            expect(parsedActual["store"]).toBe(false);
          }
        },
      ),
      { numRuns: 120 },
    );
  });

  it("openai-responses: streaming canonicalizer matches JSON.parse reference oracle and NEVER injects include_usage", async () => {
    await fc.assert(
      fc.asyncProperty(
        responsesRoutesArb,
        safeTextArb,
        safeTextArb,
        fc.boolean(),
        fc.boolean(),
        wsArb,
        chunkSizeArb,
        async (model, instructions, inputText, stream, putModelLast, ws, chunkSize) => {
          const payload: Record<string, unknown> = {
            model,
            instructions,
            input: [{ role: "user", content: [{ type: "input_text", text: inputText }] }],
            stream,
            store: true,
          };
          if (model.startsWith("o3") || model.startsWith("o4-mini") || model.startsWith("gpt-5")) {
            payload["reasoning"] = { effort: "low", summary: "auto" };
          }

          const rawJson = serializeWithCustomKeyOrder(payload, putModelLast, ws);
          const expected = referenceCanonicalize(rawJson, "openai-responses");
          const actual = await canonicalizeRequestBytes(rawJson, {
            wireEndpoint: "openai-responses",
            contentEncoding: "identity",
            chunkSize,
          });
          const parsedActual = JSON.parse(actual.outputJson) as Record<string, unknown>;
          expect(parsedActual).toEqual(expected);
          expect(parsedActual["store"]).toBe(false);
          expect("stream_options" in parsedActual).toBe(false);
        },
      ),
      { numRuns: 80 },
    );
  });

  it("anthropic-messages: streaming canonicalizer matches JSON.parse reference oracle 100%", async () => {
    await fc.assert(
      fc.asyncProperty(
        anthropicRoutesArb,
        safeTextArb,
        safeTextArb,
        fc.integer({ min: 1, max: 8192 }),
        fc.boolean(),
        fc.boolean(),
        wsArb,
        chunkSizeArb,
        async (model, sysText, userText, maxTokens, stream, putModelLast, ws, chunkSize) => {
          const payload: Record<string, unknown> = {
            model,
            max_tokens: maxTokens,
            stream,
            system: [{ type: "text", text: sysText, cache_control: { type: "ephemeral" } }],
            messages: [{ role: "user", content: [{ type: "text", text: userText }] }],
          };
          if (
            model.startsWith("claude-sonnet-4") ||
            model.startsWith("claude-opus-4") ||
            model.startsWith("deepseek-reasoner") ||
            model.startsWith("glm-") ||
            model.startsWith("kimi-k2-thinking") ||
            model.startsWith("minimax-")
          ) {
            payload["thinking"] = { type: "enabled", budget_tokens: 1024 };
          }

          const rawJson = serializeWithCustomKeyOrder(payload, putModelLast, ws);
          const expected = referenceCanonicalize(rawJson, "anthropic-messages");
          const actual = await canonicalizeRequestBytes(rawJson, {
            wireEndpoint: "anthropic-messages",
            contentEncoding: "identity",
            chunkSize,
          });
          const parsedActual = JSON.parse(actual.outputJson) as Record<string, unknown>;
          expect(parsedActual).toEqual(expected);
          expect("store" in parsedActual).toBe(false);
          expect("stream_options" in parsedActual).toBe(false);
        },
      ),
      { numRuns: 80 },
    );
  });

  it("adversarial smuggling fuzz: unknown keys, duplicate keys, \\uXXXX keys & trailing bytes ALWAYS fail closed with 400", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.stringMatching(/^[a-z_]{3,16}$/).filter(
          (k) =>
            ![
              "model",
              "messages",
              "max_tokens",
              "max_completion_tokens",
              "temperature",
              "top_p",
              "stop",
              "presence_penalty",
              "frequency_penalty",
              "seed",
              "logprobs",
              "top_logprobs",
              "response_format",
              "reasoning_effort",
              "thinking",
              "reasoning_split",
              "stream",
              "stream_options",
              "store",
              "n",
              "modalities",
              "tools",
              "tool_choice",
              "parallel_tool_calls",
            ].includes(k),
        ),
        fc.constantFrom("unknown_key", "duplicate_key", "unicode_key", "trailing_garbage"),
        async (evilKey, attackKind) => {
          let raw: string;
          if (attackKind === "unknown_key") {
            raw = JSON.stringify({
              model: "gpt-4o:openai",
              messages: [{ role: "user", content: "hi" }],
              [evilKey]: true,
            });
          } else if (attackKind === "duplicate_key") {
            raw = `{"model":"gpt-4o:openai","stream":false,"stream":true,"messages":[{"role":"user","content":"hi"}]}`;
          } else if (attackKind === "unicode_key") {
            const hex = evilKey.charCodeAt(0).toString(16).padStart(4, "0");
            raw = `{"model":"gpt-4o:openai","messages":[{"role":"user","content":"hi"}],"\\u${hex}${evilKey.slice(1)}":1}`;
          } else {
            raw = `{"model":"gpt-4o:openai","messages":[{"role":"user","content":"hi"}]} ${evilKey}`;
          }

          let caught: unknown;
          try {
            await canonicalizeRequestBytes(raw, {
              wireEndpoint: "openai-chat",
              contentEncoding: "identity",
              chunkSize: 5,
            });
          } catch (err) {
            caught = err;
          }
          expect(caught).toBeInstanceOf(PortokHttpError);
          expect((caught as PortokHttpError).status).toBe(400);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("unicode escape values, surrogate pairs, control chars & nested tool JSON schemas match JSON.parse 100%", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.constantFrom(
            "plain",
            'quote"here',
            "back\\slash",
            "line\nbreak\t\r",
            "\u0001\u001f",
            "🚀🎉你好世界",
            "/",
          ),
          { minLength: 1, maxLength: 6 },
        ),
        fc.constantFrom(1, 2, 3, 5),
        async (parts, chunkSize) => {
          const textVal = parts.join("");
          const rawJson = `{"messages":[{"role":"user","content":${JSON.stringify(textVal)}}],"tools":[{"type":"function","function":{"name":"calc","parameters":{"type":"object","properties":{"x":{"type":"number","minimum":-0,"maximum":1e2}}}}}],"temperature":1e-1,"model":"gpt-4o:openai"}`;
          const expected = referenceCanonicalize(rawJson, "openai-chat");
          const actual = await canonicalizeRequestBytes(rawJson, {
            wireEndpoint: "openai-chat",
            contentEncoding: "identity",
            chunkSize,
          });
          expect(JSON.parse(actual.outputJson)).toEqual(expected);
        },
      ),
      { numRuns: 80 },
    );
  });
});
