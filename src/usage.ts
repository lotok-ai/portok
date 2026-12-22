import type { ExtractedUsage, WireEndpoint } from "./types.js";

/**
 * Bounded per-event SSE line buffer ceiling (256 KiB).
 * If a single SSE data line exceeds this size (e.g. giant base64 output), the usage
 * extractor drops ONLY its sideband parse buffer while forwarding 100% of raw bytes
 * downstream untouched — guaranteeing O(1) bounded memory on arbitrary responses.
 */
export const MAX_SSE_LINE_BUFFER_BYTES = 262_144;

/** Maximum non-streaming JSON response buffer parsed directly by `extractUsageFromJson`. */
export const MAX_JSON_USAGE_PARSE_BYTES = 16 * 1024 * 1024;

function asNonNegInt(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.trunc(value);
  }
  return 0;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

/**
 * Extracts normalized `ExtractedUsage` from a parsed OpenAI Chat Completions `usage` object.
 * Handles OpenAI (`prompt_tokens_details.cached_tokens`, `completion_tokens_details.reasoning_tokens`),
 * DeepSeek (`prompt_cache_hit_tokens`, `prompt_cache_miss_tokens`), GLM, Kimi, and MiniMax.
 */
export function parseOpenAiChatUsageObject(
  usageRaw: unknown,
  source: "sse" | "json",
  complete: boolean,
): ExtractedUsage | null {
  const u = asRecord(usageRaw);
  if (!u) return null;

  const hasPrompt = typeof u["prompt_tokens"] === "number";
  const hasCompletion = typeof u["completion_tokens"] === "number";
  if (!hasPrompt && !hasCompletion) return null;

  const inputTokens = asNonNegInt(u["prompt_tokens"]);
  const outputTokens = asNonNegInt(u["completion_tokens"]);

  const promptDetails = asRecord(u["prompt_tokens_details"]);
  const completionDetails = asRecord(u["completion_tokens_details"]);

  const cacheReadInputTokens = Math.max(
    asNonNegInt(promptDetails?.["cached_tokens"]),
    asNonNegInt(u["prompt_cache_hit_tokens"]),
  );
  const cacheCreationInputTokens = asNonNegInt(
    promptDetails?.["cache_creation_tokens"],
  );
  const reasoningTokens = Math.max(
    asNonNegInt(completionDetails?.["reasoning_tokens"]),
    asNonNegInt(u["reasoning_tokens"]),
  );
  const totalTokens =
    typeof u["total_tokens"] === "number"
      ? asNonNegInt(u["total_tokens"])
      : inputTokens + outputTokens;

  return {
    inputTokens,
    outputTokens,
    reasoningTokens,
    cacheReadInputTokens,
    cacheCreationInputTokens,
    totalTokens,
    source,
    complete,
  };
}

/**
 * Extracts normalized `ExtractedUsage` from an OpenAI Responses `usage` object
 * (found in `response.completed` SSE event or top-level JSON response).
 */
export function parseOpenAiResponsesUsageObject(
  usageRaw: unknown,
  source: "sse" | "json",
  complete: boolean,
): ExtractedUsage | null {
  const u = asRecord(usageRaw);
  if (!u) return null;

  const hasInput = typeof u["input_tokens"] === "number";
  const hasOutput = typeof u["output_tokens"] === "number";
  if (!hasInput && !hasOutput) return null;

  const inputTokens = asNonNegInt(u["input_tokens"]);
  const outputTokens = asNonNegInt(u["output_tokens"]);
  const inputDetails = asRecord(u["input_tokens_details"]);
  const outputDetails = asRecord(u["output_tokens_details"]);

  const cacheReadInputTokens = asNonNegInt(inputDetails?.["cached_tokens"]);
  const reasoningTokens = asNonNegInt(outputDetails?.["reasoning_tokens"]);
  const totalTokens =
    typeof u["total_tokens"] === "number"
      ? asNonNegInt(u["total_tokens"])
      : inputTokens + outputTokens;

  return {
    inputTokens,
    outputTokens,
    reasoningTokens,
    cacheReadInputTokens,
    cacheCreationInputTokens: 0,
    totalTokens,
    source,
    complete,
  };
}

/**
 * Extracts normalized `ExtractedUsage` from an Anthropic Messages `usage` object.
 */
export function parseAnthropicUsageObject(
  usageRaw: unknown,
  source: "sse" | "json",
  complete: boolean,
): ExtractedUsage | null {
  const u = asRecord(usageRaw);
  if (!u) return null;

  const hasAny =
    typeof u["input_tokens"] === "number" ||
    typeof u["output_tokens"] === "number" ||
    typeof u["cache_read_input_tokens"] === "number" ||
    typeof u["cache_creation_input_tokens"] === "number";
  if (!hasAny) return null;

  const inputTokens = asNonNegInt(u["input_tokens"]);
  const outputTokens = asNonNegInt(u["output_tokens"]);
  const cacheReadInputTokens = asNonNegInt(u["cache_read_input_tokens"]);
  const cacheCreationInputTokens = asNonNegInt(u["cache_creation_input_tokens"]);

  return {
    inputTokens,
    outputTokens,
    reasoningTokens: 0,
    cacheReadInputTokens,
    cacheCreationInputTokens,
    totalTokens:
      inputTokens +
      outputTokens +
      cacheReadInputTokens +
      cacheCreationInputTokens,
    source,
    complete,
  };
}

/**
 * Extracts usage from a non-streaming JSON response payload (UTF-8 string or Uint8Array).
 */
export function extractUsageFromJsonResponse(
  wireEndpoint: WireEndpoint,
  body: string | Uint8Array,
): ExtractedUsage | null {
  const text =
    typeof body === "string"
      ? body
      : body.byteLength <= MAX_JSON_USAGE_PARSE_BYTES
        ? new TextDecoder("utf-8", { fatal: false }).decode(body)
        : "";
  if (text.trim().length === 0) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }

  const root = asRecord(parsed);
  if (!root) return null;

  switch (wireEndpoint) {
    case "openai-chat":
      return parseOpenAiChatUsageObject(root["usage"], "json", true);
    case "openai-responses":
      return parseOpenAiResponsesUsageObject(root["usage"], "json", true);
    case "anthropic-messages":
      return parseAnthropicUsageObject(root["usage"], "json", true);
  }
}

/**
 * Stateful bounded-memory SSE usage parser supporting all 3 standard wire dialects:
 * - `openai-chat`: captures `usage` from final SSE chunk (and marks complete on `[DONE]` or usage arrival).
 * - `openai-responses`: captures `response.usage` from `response.completed` (and fallback `response.incomplete`/`response.failed`).
 * - `anthropic-messages`: merges `message_start` (`message.usage`) + `message_delta` (`usage`) + `message_stop`.
 */
export class StreamingSseUsageAccumulator {
  private readonly wireEndpoint: WireEndpoint;
  private readonly decoder = new TextDecoder("utf-8", { fatal: false });

  private lineBuf = "";
  private lineOverflowed = false;
  private currentEventType = "";
  private dataLines: string[] = [];
  private dataBytes = 0;
  private eventOverflowed = false;

  // Accumulated usage state
  private sawUsage = false;
  private complete = false;
  private inputTokens = 0;
  private outputTokens = 0;
  private reasoningTokens = 0;
  private cacheReadInputTokens = 0;
  private cacheCreationInputTokens = 0;
  private totalTokens?: number;

  public constructor(wireEndpoint: WireEndpoint) {
    this.wireEndpoint = wireEndpoint;
  }

  public feedBytes(chunk: Uint8Array): void {
    const decoded = this.decoder.decode(chunk, { stream: true });
    if (decoded.length > 0) {
      this.feedText(decoded);
    }
  }

  public finish(): ExtractedUsage | null {
    const tail = this.decoder.decode(new Uint8Array(0), { stream: false });
    if (tail.length > 0) {
      this.feedText(tail);
    }
    if (this.lineBuf.length > 0) {
      this.processLine(this.lineBuf);
      this.lineBuf = "";
    }
    this.dispatchEvent();
    return this.getUsage();
  }

  public getUsage(): ExtractedUsage | null {
    if (!this.sawUsage) return null;
    return {
      inputTokens: this.inputTokens,
      outputTokens: this.outputTokens,
      reasoningTokens: this.reasoningTokens,
      cacheReadInputTokens: this.cacheReadInputTokens,
      cacheCreationInputTokens: this.cacheCreationInputTokens,
      ...(this.totalTokens !== undefined ? { totalTokens: this.totalTokens } : {}),
      source: "sse",
      complete: this.complete,
    };
  }

  private feedText(text: string): void {
    let start = 0;
    for (let i = 0; i < text.length; i += 1) {
      const ch = text.charCodeAt(i);
      if (ch === 0x0a) {
        // '\n'
        let segment = text.slice(start, i);
        if (segment.endsWith("\r")) {
          segment = segment.slice(0, -1);
        }
        if (!this.lineOverflowed) {
          if (this.lineBuf.length + segment.length > MAX_SSE_LINE_BUFFER_BYTES) {
            this.lineOverflowed = true;
            this.lineBuf = "";
          } else {
            const fullLine = this.lineBuf + segment;
            this.lineBuf = "";
            this.processLine(fullLine);
          }
        } else {
          // End of oversized line: reset overflow state for next line.
          this.lineOverflowed = false;
          this.eventOverflowed = true;
        }
        start = i + 1;
      }
    }

    if (start < text.length && !this.lineOverflowed) {
      const remainder = text.slice(start);
      if (this.lineBuf.length + remainder.length > MAX_SSE_LINE_BUFFER_BYTES) {
        this.lineOverflowed = true;
        this.lineBuf = "";
      } else {
        this.lineBuf += remainder;
      }
    }
  }

  private processLine(rawLine: string): void {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line === "") {
      this.dispatchEvent();
      return;
    }
    if (line.startsWith(":")) {
      // SSE comment heartbeat
      return;
    }
    if (line.startsWith("event:")) {
      this.currentEventType = line.slice(6).trim();
      return;
    }
    if (line.startsWith("data:")) {
      if (this.eventOverflowed) return;
      let payload = line.slice(5);
      if (payload.startsWith(" ")) {
        payload = payload.slice(1);
      }
      if (this.dataBytes + payload.length > MAX_SSE_LINE_BUFFER_BYTES) {
        this.eventOverflowed = true;
        this.dataLines = [];
        this.dataBytes = 0;
        return;
      }
      this.dataLines.push(payload);
      this.dataBytes += payload.length;
    }
  }

  private dispatchEvent(): void {
    const eventType = this.currentEventType;
    const overflowed = this.eventOverflowed;
    const data = this.dataLines.length > 0 ? this.dataLines.join("\n").trim() : "";

    this.currentEventType = "";
    this.dataLines = [];
    this.dataBytes = 0;
    this.eventOverflowed = false;

    if (overflowed || data.length === 0) {
      return;
    }
    if (data === "[DONE]") {
      this.complete = true;
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    const obj = asRecord(parsed);
    if (!obj) return;

    switch (this.wireEndpoint) {
      case "openai-chat": {
        const usage = parseOpenAiChatUsageObject(obj["usage"], "sse", this.complete);
        if (usage) {
          this.sawUsage = true;
          this.inputTokens = usage.inputTokens;
          this.outputTokens = usage.outputTokens;
          this.reasoningTokens = usage.reasoningTokens;
          this.cacheReadInputTokens = usage.cacheReadInputTokens;
          this.cacheCreationInputTokens = usage.cacheCreationInputTokens;
          this.totalTokens = usage.totalTokens;
        }
        break;
      }

      case "openai-responses": {
        const payloadType =
          typeof obj["type"] === "string" ? obj["type"] : eventType;
        if (
          payloadType === "response.completed" ||
          payloadType === "response.incomplete" ||
          payloadType === "response.failed"
        ) {
          const responseObj = asRecord(obj["response"]);
          const usage = parseOpenAiResponsesUsageObject(
            responseObj?.["usage"] ?? obj["usage"],
            "sse",
            payloadType === "response.completed",
          );
          if (usage) {
            this.sawUsage = true;
            this.inputTokens = usage.inputTokens;
            this.outputTokens = usage.outputTokens;
            this.reasoningTokens = usage.reasoningTokens;
            this.cacheReadInputTokens = usage.cacheReadInputTokens;
            this.cacheCreationInputTokens = usage.cacheCreationInputTokens;
            this.totalTokens = usage.totalTokens;
          }
          if (payloadType === "response.completed") {
            this.complete = true;
          }
        }
        break;
      }

      case "anthropic-messages": {
        const payloadType =
          typeof obj["type"] === "string" ? obj["type"] : eventType;
        if (payloadType === "message_start") {
          const messageObj = asRecord(obj["message"]);
          const usage = parseAnthropicUsageObject(
            messageObj?.["usage"],
            "sse",
            false,
          );
          if (usage) {
            this.sawUsage = true;
            this.inputTokens = usage.inputTokens;
            this.outputTokens = Math.max(this.outputTokens, usage.outputTokens);
            this.cacheReadInputTokens = usage.cacheReadInputTokens;
            this.cacheCreationInputTokens = usage.cacheCreationInputTokens;
            this.totalTokens =
              this.inputTokens +
              this.outputTokens +
              this.cacheReadInputTokens +
              this.cacheCreationInputTokens;
          }
        } else if (payloadType === "message_delta") {
          const usageObj = asRecord(obj["usage"]);
          if (usageObj) {
            this.sawUsage = true;
            if (typeof usageObj["output_tokens"] === "number") {
              this.outputTokens = asNonNegInt(usageObj["output_tokens"]);
            }
            if (typeof usageObj["input_tokens"] === "number") {
              this.inputTokens = Math.max(
                this.inputTokens,
                asNonNegInt(usageObj["input_tokens"]),
              );
            }
            if (typeof usageObj["cache_read_input_tokens"] === "number") {
              this.cacheReadInputTokens = Math.max(
                this.cacheReadInputTokens,
                asNonNegInt(usageObj["cache_read_input_tokens"]),
              );
            }
            if (typeof usageObj["cache_creation_input_tokens"] === "number") {
              this.cacheCreationInputTokens = Math.max(
                this.cacheCreationInputTokens,
                asNonNegInt(usageObj["cache_creation_input_tokens"]),
              );
            }
            this.totalTokens =
              this.inputTokens +
              this.outputTokens +
              this.cacheReadInputTokens +
              this.cacheCreationInputTokens;
          }
        } else if (payloadType === "message_stop") {
          this.complete = true;
        }
        break;
      }
    }
  }
}

export interface UsagePassthroughStreamHandle {
  readonly transform: ReadableWritablePair<Uint8Array, Uint8Array>;
  readonly getUsage: () => ExtractedUsage | null;
  readonly getOutputBytes: () => number;
}

/**
 * Creates a byte-exact Web Standard `ReadableWritablePair` (`pipeThrough`-compatible)
 * that forwards upstream SSE chunks downstream untouched with backpressure while
 * extracting usage in bounded memory.
 *
 * Calls `onFinalize` exactly once across flush (EOF) and cancel (client abort),
 * compatible across Cloudflare Workers, Node.js LTS, Bun, and Deno.
 */
export function createSseUsageExtractorTransform(
  wireEndpoint: WireEndpoint,
  onFinalize?: (result: {
    readonly usage: ExtractedUsage | null;
    readonly outputBytes: number;
    readonly reason: "flush" | "cancel";
  }) => void,
): UsagePassthroughStreamHandle {
  const accumulator = new StreamingSseUsageAccumulator(wireEndpoint);
  let outputBytes = 0;

  const finalizeOnce = createOnceFinalizer((reason: "flush" | "cancel") => {
    const usage = accumulator.finish();
    onFinalize?.({ usage, outputBytes, reason });
  });

  const inner = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      outputBytes += chunk.byteLength;
      accumulator.feedBytes(chunk);
      controller.enqueue(chunk);
    },
    flush() {
      finalizeOnce("flush");
    },
  });

  const innerReader = inner.readable.getReader();
  const readable = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const res = await innerReader.read();
      if (res.done) {
        finalizeOnce("flush");
        controller.close();
        return;
      }
      controller.enqueue(res.value);
    },
    async cancel(reason) {
      finalizeOnce("cancel");
      await innerReader.cancel(reason).catch(() => undefined);
    },
  });

  return {
    transform: {
      readable,
      writable: inner.writable,
    },
    getUsage: () => accumulator.getUsage(),
    getOutputBytes: () => outputBytes,
  };
}

/**
 * Guarantees a termination hook (settlement / cleanup across `flush`, `cancel`,
 * `request.signal` abort, `pipeTo().catch()`, and 15m timeout) executes at most once.
 */
export function createOnceFinalizer<TArgs extends unknown[], TResult>(
  fn: (...args: TArgs) => TResult,
): (...args: TArgs) => TResult | undefined {
  let called = false;
  return (...args: TArgs): TResult | undefined => {
    if (called) return undefined;
    called = true;
    return fn(...args);
  };
}
