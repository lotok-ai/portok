import {
  ANTHROPIC_CACHE_CONTROL_KEYS,
  ANTHROPIC_CONTENT_BLOCK_KEYS,
  ANTHROPIC_CONTENT_BLOCK_TYPES,
  ANTHROPIC_IMAGE_MEDIA_TYPES,
  ANTHROPIC_IMAGE_SOURCE_KEYS,
  ANTHROPIC_MESSAGE_KEYS,
  ANTHROPIC_MESSAGE_ROLES,
  ANTHROPIC_ROOT_UNION_KEYS,
  ANTHROPIC_SYSTEM_BLOCK_KEYS,
  ANTHROPIC_THINKING_CONFIG_KEYS,
  ANTHROPIC_THINKING_CONFIG_TYPES,
  ANTHROPIC_TOOL_CHOICE_KEYS,
  ANTHROPIC_TOOL_CHOICE_TYPES,
  ANTHROPIC_TOOL_KEYS,
  ANTHROPIC_TOOL_RESULT_BLOCK_KEYS,
  CHAT_CONTENT_BLOCK_KEYS,
  CHAT_IMAGE_URL_KEYS,
  CHAT_JSON_SCHEMA_KEYS,
  CHAT_MESSAGE_KEYS,
  CHAT_MESSAGE_ROLES,
  CHAT_REASONING_EFFORT_UNION_VALUES,
  CHAT_RESPONSE_FORMAT_KEYS,
  CHAT_ROOT_UNION_KEYS,
  CHAT_STREAM_OPTIONS_KEYS,
  CHAT_THINKING_TOGGLE_KEYS,
  CHAT_THINKING_TOGGLE_TYPES,
  CHAT_TOOL_CALL_FUNCTION_KEYS,
  CHAT_TOOL_CALL_KEYS,
  CHAT_TOOL_CHOICE_FUNCTION_KEYS,
  CHAT_TOOL_CHOICE_OBJECT_KEYS,
  CHAT_TOOL_CHOICE_STRINGS,
  CHAT_TOOL_FUNCTION_KEYS,
  CHAT_TOOL_KEYS,
  DEFAULT_ZONE_MAX_BODY_BYTES,
  IMAGE_DETAIL_VALUES,
  RESPONSES_CONTENT_PART_KEYS,
  RESPONSES_CONTENT_PART_TYPES,
  RESPONSES_INPUT_ITEM_KEYS,
  RESPONSES_INPUT_ITEM_TYPES,
  RESPONSES_MESSAGE_ROLES,
  RESPONSES_REASONING_KEYS,
  RESPONSES_REASONING_SUMMARY_KEYS,
  RESPONSES_REASONING_SUMMARY_VALUES,
  RESPONSES_ROOT_UNION_KEYS,
  RESPONSES_STREAM_OPTIONS_KEYS,
  RESPONSES_TEXT_FORMAT_KEYS,
  RESPONSES_TEXT_KEYS,
  RESPONSES_TOOL_CHOICE_OBJECT_KEYS,
  RESPONSES_TOOL_KEYS,
  RESPONSES_TRUNCATION_VALUES,
  RESPONSES_VERBOSITY_VALUES,
  WIRE_ENDPOINT_MAX_UPSTREAM_BODY_BYTES,
  isValidBase64ImageDataUrlPrefix,
  validateAnthropicBetaFlags,
} from "./allowlist.js";
import { BUNDLED_ALPHA_REGISTRY_BUNDLE } from "./generated/alpha-registry.js";
import { resolveRoute } from "./routing.js";
import { IncrementalSha256 } from "./sha256.js";
import {
  PortokHttpError,
  type AlphaProviderSlug,
  type CanonicalOutputSink,
  type CanonicalizeStreamOptions,
  type CanonicalizeStreamResult,
  type CanonicalizedControlMetadata,
  type PortokRegistryBundle,
  type ResolvedRoute,
  type WireEndpoint,
} from "./types.js";

/** Hard nesting depth ceiling per ADR-1 & T12. */
export const MAX_JSON_NESTING_DEPTH = 64;

/** Maximum object key length (prevents adversarial memory growth in seenKeys). */
const MAX_KEY_LENGTH = 256;

/** Maximum keys allowed per single JSON object (bounds per-frame Set memory). */
const MAX_KEYS_PER_OBJECT = 4096;

/** Maximum characters in a single RFC 8259 number literal. */
const MAX_NUMBER_TOKEN_LENGTH = 64;

/** Maximum incoming slice decoded at once so peak string window stays <= 64 KiB. */
const MAX_DECODE_SLICE_BYTES = 65_536;

/** Output scratch flush threshold (16 KiB). */
const OUTPUT_FLUSH_THRESHOLD_BYTES = 16_384;

const textEncoder = new TextEncoder();

type SchemaKind =
  // Root objects
  | "chat_root"
  | "responses_root"
  | "anthropic_root"
  // Primitives / generic
  | "string"
  | "non_empty_string"
  | "nullable_string"
  | "string_or_string_array_or_null"
  | "string_array"
  | "text_only_modality_array"
  | "number"
  | "nullable_number"
  | "int"
  | "nullable_int"
  | "non_neg_int"
  | "nullable_non_neg_int"
  | "positive_int"
  | "nullable_positive_int"
  | "literal_one_or_null"
  | "boolean"
  | "nullable_boolean"
  | "freeform_value"
  | "freeform_object"
  | "nullable_freeform_object"
  | "freeform_array"
  // Chat Completions sub-schemas
  | "chat_messages_array"
  | "chat_message"
  | "chat_message_content"
  | "chat_content_block"
  | "chat_image_url"
  | "chat_tool_calls_array"
  | "chat_tool_call"
  | "chat_tool_call_function"
  | "chat_tools_array"
  | "chat_tool"
  | "chat_tool_function"
  | "chat_tool_choice"
  | "chat_tool_choice_function"
  | "chat_response_format"
  | "chat_json_schema"
  | "chat_stream_options"
  | "chat_reasoning_effort"
  | "chat_thinking_toggle"
  // Responses sub-schemas
  | "responses_input"
  | "responses_input_item"
  | "responses_content_parts_or_string"
  | "responses_content_parts_array"
  | "responses_content_part"
  | "responses_reasoning_summary_array"
  | "responses_reasoning_summary_item"
  | "responses_text"
  | "responses_text_format"
  | "responses_reasoning"
  | "responses_stream_options"
  | "responses_tools_array"
  | "responses_tool"
  | "responses_tool_choice"
  | "responses_truncation"
  // Anthropic sub-schemas
  | "anthropic_system"
  | "anthropic_system_block"
  | "anthropic_messages_array"
  | "anthropic_message"
  | "anthropic_message_content"
  | "anthropic_content_block"
  | "anthropic_tool_result_content"
  | "anthropic_tool_result_block"
  | "anthropic_image_source"
  | "anthropic_cache_control"
  | "anthropic_thinking_config"
  | "anthropic_tools_array"
  | "anthropic_tool"
  | "anthropic_tool_choice";

type StringCaptureKind =
  | "none"
  | "short_exact"
  | "base64_image_url"
  | "base64_data"
  | "text_content"
  | "system_text_content";

interface ObjectFrame {
  readonly container: "object";
  readonly schema: SchemaKind;
  readonly suppressOutput: boolean;
  emittedCount: number;
  readonly seenKeys: Set<string>;
  objectState: "key_or_end" | "colon" | "value" | "comma_or_end";
  currentKey: string | null;
  currentCanonicalKey: string | null;
  currentChildSuppress: boolean;
  currentChildSchema: SchemaKind;
  currentChildCapture: StringCaptureKind;
  // Discriminator / validation fields (all O(1) small strings/booleans)
  discType?: string;
  roleValue?: string;
  ttlValue?: string;
  isSystemMessage?: boolean;
  sawReasoningTextPart?: boolean;
  sawMessageContentPart?: boolean;
  sawStringContent?: boolean;
}

interface ArrayFrame {
  readonly container: "array";
  readonly schema: SchemaKind;
  readonly suppressOutput: boolean;
  emittedCount: number;
  arrayState: "value_or_end" | "comma_or_end";
  readonly elementSchema: SchemaKind;
  readonly elementCapture: StringCaptureKind;
  itemCount: number;
  /** Propagated from parent message when role is system/developer. */
  readonly isSystemContext: boolean;
}

type ParserFrame = ObjectFrame | ArrayFrame;

type LexerState = "IDLE" | "STRING" | "NUMBER" | "LITERAL" | "DONE";

type NumberSubState =
  | "minus"
  | "zero"
  | "int"
  | "dot"
  | "frac"
  | "exp_sign"
  | "exp_first"
  | "exp";

function hexDigitValue(code: number): number {
  if (code >= 0x30 && code <= 0x39) return code - 0x30;
  if (code >= 0x41 && code <= 0x46) return code - 0x41 + 10;
  if (code >= 0x61 && code <= 0x66) return code - 0x61 + 10;
  return -1;
}

function isRfc8259Whitespace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
}

/**
 * Computes exact UTF-8 byte length of a JS string in O(n) with zero heap allocations.
 */
function utf8ByteLength(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < str.length) {
        const next = str.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          bytes += 4;
          i += 1;
          continue;
        }
      }
      bytes += 3;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * Escapes a single BMP/Unicode string canonically for RFC 8259 JSON string output.
 * Never passes raw unvalidated input bytes through.
 */
function escapeCanonicalJsonStringSegment(segment: string): string {
  let result = "";
  let runStart = 0;
  for (let i = 0; i < segment.length; i += 1) {
    const code = segment.charCodeAt(i);
    let replacement: string | null = null;
    if (code === 0x22) {
      replacement = '\\"';
    } else if (code === 0x5c) {
      replacement = "\\\\";
    } else if (code === 0x08) {
      replacement = "\\b";
    } else if (code === 0x0c) {
      replacement = "\\f";
    } else if (code === 0x0a) {
      replacement = "\\n";
    } else if (code === 0x0d) {
      replacement = "\\r";
    } else if (code === 0x09) {
      replacement = "\\t";
    } else if (code < 0x20) {
      replacement = `\\u${code.toString(16).padStart(4, "0")}`;
    } else if (code >= 0xd800 && code <= 0xdfff) {
      // Keep valid surrogate pairs intact as UTF-8; escape lone surrogates.
      if (
        code <= 0xdbff &&
        i + 1 < segment.length &&
        segment.charCodeAt(i + 1) >= 0xdc00 &&
        segment.charCodeAt(i + 1) <= 0xdfff
      ) {
        i += 1;
        continue;
      }
      replacement = `\\u${code.toString(16).padStart(4, "0")}`;
    }
    if (replacement !== null) {
      if (i > runStart) {
        result += segment.slice(runStart, i);
      }
      result += replacement;
      runStart = i + 1;
    }
  }
  if (runStart === 0) {
    return segment;
  }
  if (runStart < segment.length) {
    result += segment.slice(runStart);
  }
  return result;
}

function make413Error(
  bytes: number,
  zoneMaxBytes: number,
  upstreamMaxBytes: number,
  reason: string,
  provider?: AlphaProviderSlug,
): PortokHttpError {
  if (bytes > zoneMaxBytes) {
    return new PortokHttpError({
      status: 413,
      code: "request_body_too_large",
      message: `${reason}: exceeds Cloudflare Zone limit of ${zoneMaxBytes} bytes`,
      provider,
      source: "zone_limit",
    });
  }
  return new PortokHttpError({
    status: 413,
    code: "request_too_large",
    message: `${reason}: exceeds ${provider ?? "upstream"} request limit of ${upstreamMaxBytes} bytes`,
    provider,
    source: "upstream_limit",
  });
}

class StreamingCanonicalizer {
  private readonly wireEndpoint: WireEndpoint;
  private readonly zoneMaxBytes: number;
  private upstreamMaxBytes: number;
  private effectiveMaxBytes: number;
  private readonly upstreamMaxBytesOverride?: number;
  private readonly pathRoute?: string;
  private readonly routeHeader?: string;
  private readonly defaultRoute?: string;
  private readonly anthropicBetaFlags: readonly string[];
  private readonly registry: PortokRegistryBundle;
  private readonly sink: CanonicalOutputSink;

  private readonly utf8Decoder = new TextDecoder("utf-8", {
    fatal: true,
    ignoreBOM: true,
  });

  // Fixed-size output scratch buffer (32 KiB) to batch async sink writes with O(1) RAM.
  private readonly outBuf = new Uint8Array(OUTPUT_FLUSH_THRESHOLD_BYTES * 2);
  private outPos = 0;
  private totalOutputBytes = 0;
  private totalInputBytes = 0;

  // Parser stack (strictly bounded by MAX_JSON_NESTING_DEPTH = 64).
  private readonly stack: ParserFrame[] = [];
  private lexerState: LexerState = "IDLE";

  // String lexer state
  private stringMode: "key" | "value" = "key";
  private stringSubState: "normal" | "escape" | "u1" | "u2" | "u3" | "u4" = "normal";
  private unicodeAccum = 0;
  private pendingHighSurrogate: number | null = null;
  private keyBuf = "";
  private activeValueSchema: SchemaKind = "string";
  private activeValueSuppress = false;
  private activeStringCapture: StringCaptureKind = "none";
  private activeStringBuf = "";
  private activeStringCharLen = 0;
  private activeStringKey: string | null = null;
  private activeStringParent: ObjectFrame | ArrayFrame | null = null;

  // Number lexer state
  private numSubState: NumberSubState = "int";
  private numBuf = "";
  private activeNumSchema: SchemaKind = "number";
  private activeNumSuppress = false;
  private activeNumKey: string | null = null;
  private activeNumParent: ObjectFrame | ArrayFrame | null = null;

  // Literal lexer state
  private litTarget = "";
  private litIndex = 0;
  private activeLitSchema: SchemaKind = "boolean";
  private activeLitSuppress = false;
  private activeLitKey: string | null = null;
  private activeLitParent: ObjectFrame | ArrayFrame | null = null;

  // O(1) Control metadata & deferred triplet intersection flags collected in the single streaming pass
  private rawModel: string | null = null;
  private resolvedRoute: ResolvedRoute | null = null;
  private streamFlag = false;
  private maxCompletionTokens?: number;
  private maxTokens?: number;
  private maxOutputTokens?: number;
  private reasoningEffortValue?: string;
  private sawMessageReasoningContent = false;
  private sawCacheControl = false;
  private textBytes = 0;
  private mediaBase64Bytes = 0;
  private systemHasher: IncrementalSha256 | null = null;

  public constructor(options: CanonicalizeStreamOptions) {
    this.wireEndpoint = options.wireEndpoint;
    this.zoneMaxBytes = options.zoneMaxBytes ?? DEFAULT_ZONE_MAX_BODY_BYTES;
    this.upstreamMaxBytesOverride = options.upstreamMaxBytesOverride;
    const initialUpstream =
      options.upstreamMaxBytesOverride ??
      WIRE_ENDPOINT_MAX_UPSTREAM_BODY_BYTES[options.wireEndpoint];
    this.upstreamMaxBytes = initialUpstream;
    this.effectiveMaxBytes = Math.min(this.zoneMaxBytes, this.upstreamMaxBytes);
    this.pathRoute = options.pathRoute;
    this.routeHeader = options.routeHeader;
    this.defaultRoute = options.defaultRoute;
    this.anthropicBetaFlags = options.anthropicBetaFlags ?? [];
    this.registry = options.registry ?? BUNDLED_ALPHA_REGISTRY_BUNDLE;
    this.sink = options.sink;
  }

  public getEffectiveMaxBytes(): number {
    return this.effectiveMaxBytes;
  }

  public getUpstreamMaxBytes(): number {
    return this.upstreamMaxBytes;
  }

  public getResolvedProvider(): AlphaProviderSlug | undefined {
    return this.resolvedRoute?.providerSlug;
  }

  public recordDecompressedInputBytes(totalBytes: number): void {
    this.totalInputBytes = totalBytes;
  }

  private fail(code: string, message: string): never {
    throw new PortokHttpError({
      status: 400,
      code,
      message,
      provider: this.resolvedRoute?.providerSlug,
    });
  }

  private onRootModelDecoded(rawModel: string): void {
    this.rawModel = rawModel;
    const resolved = resolveRoute({
      wireEndpoint: this.wireEndpoint,
      rawModel,
      pathRoute: this.pathRoute,
      routeHeader: this.routeHeader,
      defaultRoute: this.defaultRoute,
      registry: this.registry,
    });
    this.resolvedRoute = resolved;

    // Immediately tighten upstream max body bytes to the exact triplet's limit.
    const tripletMax =
      this.upstreamMaxBytesOverride !== undefined
        ? Math.min(
            this.upstreamMaxBytesOverride,
            resolved.profile.upstream_max_body_bytes,
          )
        : resolved.profile.upstream_max_body_bytes;
    this.upstreamMaxBytes = tripletMax;
    this.effectiveMaxBytes = Math.min(this.zoneMaxBytes, this.upstreamMaxBytes);

    if (this.totalInputBytes > this.effectiveMaxBytes) {
      throw make413Error(
        this.totalInputBytes,
        this.zoneMaxBytes,
        this.upstreamMaxBytes,
        "Request body exceeds triplet upstream size limit",
        resolved.providerSlug,
      );
    }
    if (this.totalOutputBytes > this.effectiveMaxBytes) {
      throw make413Error(
        this.totalOutputBytes,
        this.zoneMaxBytes,
        this.upstreamMaxBytes,
        "Canonicalized payload exceeds triplet upstream size limit",
        resolved.providerSlug,
      );
    }

    this.sink.onModelObserved?.(rawModel, resolved);
  }

  private async emitAscii(ascii: string): Promise<void> {
    const len = ascii.length;
    if (this.totalOutputBytes + len > this.effectiveMaxBytes) {
      throw make413Error(
        this.totalOutputBytes + len,
        this.zoneMaxBytes,
        this.upstreamMaxBytes,
        "Canonicalized payload exceeds size limit",
        this.resolvedRoute?.providerSlug,
      );
    }
    if (this.outPos + len > this.outBuf.byteLength) {
      await this.flushOutput();
    }
    if (len > this.outBuf.byteLength) {
      const encoded = textEncoder.encode(ascii);
      this.totalOutputBytes += encoded.byteLength;
      await this.sink.write(encoded);
      return;
    }
    for (let i = 0; i < len; i += 1) {
      this.outBuf[this.outPos + i] = ascii.charCodeAt(i);
    }
    this.outPos += len;
    this.totalOutputBytes += len;
    if (this.outPos >= OUTPUT_FLUSH_THRESHOLD_BYTES) {
      await this.flushOutput();
    }
  }

  private async emitUtf8String(text: string): Promise<void> {
    if (text.length === 0) return;
    let offset = 0;
    while (offset < text.length) {
      if (this.outPos >= OUTPUT_FLUSH_THRESHOLD_BYTES) {
        await this.flushOutput();
      }
      let end = Math.min(offset + 4096, text.length);
      if (end < text.length) {
        const lastCode = text.charCodeAt(end - 1);
        if (lastCode >= 0xd800 && lastCode <= 0xdbff && end - 1 > offset) {
          end -= 1;
        }
      }
      const slice = text.slice(offset, end);
      const target = this.outBuf.subarray(this.outPos);
      const res = textEncoder.encodeInto(slice, target);
      const written = res.written;
      if (written === 0) {
        await this.flushOutput();
        continue;
      }
      if (this.totalOutputBytes + written > this.effectiveMaxBytes) {
        throw make413Error(
          this.totalOutputBytes + written,
          this.zoneMaxBytes,
          this.upstreamMaxBytes,
          "Canonicalized payload exceeds size limit",
          this.resolvedRoute?.providerSlug,
        );
      }
      this.outPos += written;
      this.totalOutputBytes += written;
      offset += res.read;
      if (this.outPos >= OUTPUT_FLUSH_THRESHOLD_BYTES) {
        await this.flushOutput();
      }
    }
  }

  private async flushOutput(): Promise<void> {
    if (this.outPos === 0) return;
    const chunk = this.outBuf.slice(0, this.outPos);
    this.outPos = 0;
    await this.sink.write(chunk);
  }

  private hashSystemPromptSegment(segment: string): void {
    if (segment.length === 0) return;
    if (!this.systemHasher) {
      this.systemHasher = new IncrementalSha256();
    }
    this.systemHasher.updateUtf8(segment);
  }

  private rootSchema(): SchemaKind {
    switch (this.wireEndpoint) {
      case "openai-chat":
        return "chat_root";
      case "openai-responses":
        return "responses_root";
      case "anthropic-messages":
        return "anthropic_root";
    }
  }

  private currentValueContext(): {
    schema: SchemaKind;
    suppress: boolean;
    capture: StringCaptureKind;
    key: string | null;
    parent: ObjectFrame | ArrayFrame | null;
  } {
    const top = this.stack[this.stack.length - 1];
    if (!top) {
      return {
        schema: this.rootSchema(),
        suppress: false,
        capture: "none",
        key: null,
        parent: null,
      };
    }
    if (top.container === "object") {
      return {
        schema: top.currentChildSchema,
        suppress: top.suppressOutput || top.currentChildSuppress,
        capture: top.currentChildCapture,
        key: top.currentKey,
        parent: top,
      };
    }
    return {
      schema: top.elementSchema,
      suppress: top.suppressOutput,
      capture: top.elementCapture,
      key: null,
      parent: top,
    };
  }

  private async prepareValueStart(): Promise<void> {
    const top = this.stack[this.stack.length - 1];
    if (!top) return;
    if (top.container === "object") {
      if (top.objectState !== "value") {
        this.fail("invalid_json", "Unexpected value in JSON object");
      }
      if (!top.suppressOutput && !top.currentChildSuppress) {
        const canonicalKey = top.currentCanonicalKey;
        if (canonicalKey === null) {
          this.fail("internal_error", "Missing canonical key for emitted object property");
        }
        if (top.emittedCount > 0) {
          await this.emitAscii(",");
        }
        await this.emitAscii('"');
        await this.emitUtf8String(escapeCanonicalJsonStringSegment(canonicalKey));
        await this.emitAscii('":');
        top.emittedCount += 1;
      }
    } else {
      if (top.arrayState !== "value_or_end") {
        this.fail("invalid_json", "Expected ',' or ']' in JSON array");
      }
      if (!top.suppressOutput && top.emittedCount > 0) {
        await this.emitAscii(",");
      }
      if (!top.suppressOutput) {
        top.emittedCount += 1;
      }
      top.itemCount += 1;
    }
  }

  private markValueComplete(): void {
    const top = this.stack[this.stack.length - 1];
    if (!top) {
      this.lexerState = "DONE";
      return;
    }
    if (top.container === "object") {
      top.objectState = "comma_or_end";
      top.currentKey = null;
      top.currentCanonicalKey = null;
      top.currentChildSuppress = false;
    } else {
      top.arrayState = "comma_or_end";
    }
  }

  /**
   * Resolves a decoded object key against the current object frame's reviewed safe union allowlist.
   * Output JSON keys ALWAYS come from allowlist constants, never raw input bytes.
   */
  private resolveObjectKey(
    frame: ObjectFrame,
    rawKey: string,
  ): {
    canonicalKey: string;
    childSchema: SchemaKind;
    suppress: boolean;
    capture: StringCaptureKind;
  } {
    if (frame.seenKeys.has(rawKey)) {
      this.fail("duplicate_key", `Duplicate JSON object key "${rawKey}" is forbidden`);
    }
    if (frame.seenKeys.size >= MAX_KEYS_PER_OBJECT) {
      this.fail("too_many_keys", `Object exceeds max ${MAX_KEYS_PER_OBJECT} keys`);
    }
    frame.seenKeys.add(rawKey);

    const lookup = (map: ReadonlyMap<string, string>, label: string): string => {
      const canonical = map.get(rawKey);
      if (canonical === undefined) {
        this.fail(
          "disallowed_field",
          `Field "${rawKey}" is not allowed in ${label} (${this.wireEndpoint})`,
        );
      }
      return canonical;
    };

    switch (frame.schema) {
      case "freeform_object":
      case "nullable_freeform_object":
      case "freeform_value":
        return {
          canonicalKey: rawKey,
          childSchema: "freeform_value",
          suppress: false,
          capture: "none",
        };

      // ======================== OPENAI CHAT COMPLETIONS (SAFE UNION) ========================
      case "chat_root": {
        const canonicalKey = lookup(CHAT_ROOT_UNION_KEYS, "chat completions request");
        switch (canonicalKey) {
          case "model":
            // O(1) Streaming model:provider rewrite: suppress raw model & emit rewritten upstream_model_id at root `}`!
            return { canonicalKey, childSchema: "non_empty_string", suppress: true, capture: "short_exact" };
          case "messages":
            return { canonicalKey, childSchema: "chat_messages_array", suppress: false, capture: "none" };
          case "max_completion_tokens":
          case "max_tokens":
            return { canonicalKey, childSchema: "nullable_positive_int", suppress: false, capture: "none" };
          case "temperature":
          case "top_p":
          case "presence_penalty":
          case "frequency_penalty":
            return { canonicalKey, childSchema: "nullable_number", suppress: false, capture: "none" };
          case "stop":
            return { canonicalKey, childSchema: "string_or_string_array_or_null", suppress: false, capture: "none" };
          case "seed":
            return { canonicalKey, childSchema: "nullable_int", suppress: false, capture: "none" };
          case "logprobs":
            return { canonicalKey, childSchema: "nullable_boolean", suppress: false, capture: "none" };
          case "top_logprobs":
            return { canonicalKey, childSchema: "nullable_non_neg_int", suppress: false, capture: "none" };
          case "response_format":
            return { canonicalKey, childSchema: "chat_response_format", suppress: false, capture: "none" };
          case "reasoning_effort":
            // Gated against triplet PolicyProfile at root closure!
            return { canonicalKey, childSchema: "chat_reasoning_effort", suppress: false, capture: "short_exact" };
          case "thinking":
            // Gated against triplet PolicyProfile (DeepSeek / GLM / Kimi toggle) at root closure!
            return { canonicalKey, childSchema: "chat_thinking_toggle", suppress: false, capture: "none" };
          case "reasoning_split":
            // Gated against triplet PolicyProfile (MiniMax native reasoning toggle) at root closure!
            return { canonicalKey, childSchema: "boolean", suppress: false, capture: "none" };
          case "stream":
            return { canonicalKey, childSchema: "nullable_boolean", suppress: false, capture: "none" };
          case "stream_options":
            // Suppressed during scan; validated & conditionally re-emitted per triplet PolicyProfile at root `}`!
            return { canonicalKey, childSchema: "chat_stream_options", suppress: true, capture: "none" };
          case "store":
            // Suppressed during scan; rejected for non-OpenAI & forced false ONLY for OpenAI at root `}`!
            return { canonicalKey, childSchema: "nullable_boolean", suppress: true, capture: "none" };
          case "n":
            // Reject n > 1 (or n < 1); only n === 1 or null allowed.
            return { canonicalKey, childSchema: "literal_one_or_null", suppress: false, capture: "none" };
          case "modalities":
            // Reject audio modality; only ["text"] allowed (gated by triplet at root `}`).
            return { canonicalKey, childSchema: "text_only_modality_array", suppress: false, capture: "none" };
          case "tools":
            return { canonicalKey, childSchema: "chat_tools_array", suppress: false, capture: "none" };
          case "tool_choice":
            return { canonicalKey, childSchema: "chat_tool_choice", suppress: false, capture: "short_exact" };
          case "parallel_tool_calls":
            return { canonicalKey, childSchema: "boolean", suppress: false, capture: "none" };
          default:
            this.fail("disallowed_field", `Field "${rawKey}" is not allowed`);
        }
      }

      case "chat_thinking_toggle": {
        const canonicalKey = lookup(CHAT_THINKING_TOGGLE_KEYS, "chat thinking toggle");
        return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "short_exact" };
      }

      case "chat_message": {
        const canonicalKey = lookup(CHAT_MESSAGE_KEYS, "chat message");
        switch (canonicalKey) {
          case "role":
            return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "short_exact" };
          case "content":
            return {
              canonicalKey,
              childSchema: "chat_message_content",
              suppress: false,
              capture: frame.isSystemMessage ? "system_text_content" : "text_content",
            };
          case "name":
          case "tool_call_id":
            return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "none" };
          case "refusal":
            return { canonicalKey, childSchema: "nullable_string", suppress: false, capture: "text_content" };
          case "reasoning_content":
            // Gated by triplet allow_message_reasoning_content at root closure!
            this.sawMessageReasoningContent = true;
            return { canonicalKey, childSchema: "nullable_string", suppress: false, capture: "text_content" };
          case "tool_calls":
            return { canonicalKey, childSchema: "chat_tool_calls_array", suppress: false, capture: "none" };
          default:
            this.fail("disallowed_field", `Field "${rawKey}" is not allowed`);
        }
      }

      case "chat_content_block": {
        const canonicalKey = lookup(CHAT_CONTENT_BLOCK_KEYS, "chat content block");
        switch (canonicalKey) {
          case "type":
            return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "short_exact" };
          case "text":
            return {
              canonicalKey,
              childSchema: "string",
              suppress: false,
              capture: frame.isSystemMessage ? "system_text_content" : "text_content",
            };
          case "image_url":
            return { canonicalKey, childSchema: "chat_image_url", suppress: false, capture: "none" };
          default:
            this.fail("disallowed_field", `Field "${rawKey}" is not allowed`);
        }
      }

      case "chat_image_url": {
        const canonicalKey = lookup(CHAT_IMAGE_URL_KEYS, "chat image_url");
        if (canonicalKey === "url") {
          return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "base64_image_url" };
        }
        return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "short_exact" };
      }

      case "chat_tool_call": {
        const canonicalKey = lookup(CHAT_TOOL_CALL_KEYS, "chat tool_call");
        if (canonicalKey === "function") {
          return { canonicalKey, childSchema: "chat_tool_call_function", suppress: false, capture: "none" };
        }
        if (canonicalKey === "type") {
          return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "short_exact" };
        }
        return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "none" };
      }

      case "chat_tool_call_function": {
        const canonicalKey = lookup(CHAT_TOOL_CALL_FUNCTION_KEYS, "chat tool_call.function");
        return {
          canonicalKey,
          childSchema: canonicalKey === "name" ? "non_empty_string" : "string",
          suppress: false,
          capture: canonicalKey === "arguments" ? "text_content" : "none",
        };
      }

      case "chat_tool": {
        const canonicalKey = lookup(CHAT_TOOL_KEYS, "chat tool");
        if (canonicalKey === "type") {
          return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "short_exact" };
        }
        return { canonicalKey, childSchema: "chat_tool_function", suppress: false, capture: "none" };
      }

      case "chat_tool_function": {
        const canonicalKey = lookup(CHAT_TOOL_FUNCTION_KEYS, "chat tool.function");
        switch (canonicalKey) {
          case "name":
            return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "none" };
          case "description":
            return { canonicalKey, childSchema: "string", suppress: false, capture: "text_content" };
          case "parameters":
            return { canonicalKey, childSchema: "freeform_object", suppress: false, capture: "none" };
          case "strict":
            return { canonicalKey, childSchema: "nullable_boolean", suppress: false, capture: "none" };
          default:
            this.fail("disallowed_field", `Field "${rawKey}" is not allowed`);
        }
      }

      case "chat_tool_choice": {
        const canonicalKey = lookup(CHAT_TOOL_CHOICE_OBJECT_KEYS, "chat tool_choice");
        if (canonicalKey === "type") {
          return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "short_exact" };
        }
        return { canonicalKey, childSchema: "chat_tool_choice_function", suppress: false, capture: "none" };
      }

      case "chat_tool_choice_function": {
        const canonicalKey = lookup(CHAT_TOOL_CHOICE_FUNCTION_KEYS, "chat tool_choice.function");
        return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "none" };
      }

      case "chat_response_format": {
        const canonicalKey = lookup(CHAT_RESPONSE_FORMAT_KEYS, "chat response_format");
        if (canonicalKey === "type") {
          return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "short_exact" };
        }
        return { canonicalKey, childSchema: "chat_json_schema", suppress: false, capture: "none" };
      }

      case "chat_json_schema": {
        const canonicalKey = lookup(CHAT_JSON_SCHEMA_KEYS, "chat response_format.json_schema");
        switch (canonicalKey) {
          case "name":
            return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "none" };
          case "description":
            return { canonicalKey, childSchema: "string", suppress: false, capture: "none" };
          case "schema":
            return { canonicalKey, childSchema: "freeform_object", suppress: false, capture: "none" };
          case "strict":
            return { canonicalKey, childSchema: "nullable_boolean", suppress: false, capture: "none" };
          default:
            this.fail("disallowed_field", `Field "${rawKey}" is not allowed`);
        }
      }

      case "chat_stream_options": {
        const canonicalKey = lookup(CHAT_STREAM_OPTIONS_KEYS, "chat stream_options");
        return { canonicalKey, childSchema: "boolean", suppress: true, capture: "none" };
      }

      // ======================== OPENAI RESPONSES (SAFE UNION) ========================
      case "responses_root": {
        const canonicalKey = lookup(RESPONSES_ROOT_UNION_KEYS, "responses request");
        switch (canonicalKey) {
          case "model":
            // O(1) Streaming model:provider rewrite: suppress raw model & emit upstream_model_id at root `}`!
            return { canonicalKey, childSchema: "non_empty_string", suppress: true, capture: "short_exact" };
          case "input":
            return { canonicalKey, childSchema: "responses_input", suppress: false, capture: "text_content" };
          case "instructions":
            return { canonicalKey, childSchema: "nullable_string", suppress: false, capture: "system_text_content" };
          case "max_output_tokens":
            return { canonicalKey, childSchema: "nullable_positive_int", suppress: false, capture: "none" };
          case "temperature":
          case "top_p":
            return { canonicalKey, childSchema: "nullable_number", suppress: false, capture: "none" };
          case "text":
            return { canonicalKey, childSchema: "responses_text", suppress: false, capture: "none" };
          case "reasoning":
            return { canonicalKey, childSchema: "responses_reasoning", suppress: false, capture: "none" };
          case "stream":
            return { canonicalKey, childSchema: "nullable_boolean", suppress: false, capture: "none" };
          case "stream_options":
            // Responses allows ONLY `include_obfuscation`; NEVER `include_usage`.
            return { canonicalKey, childSchema: "responses_stream_options", suppress: false, capture: "none" };
          case "store":
            // Suppressed during scan; forced false per triplet PolicyProfile at root `}`!
            return { canonicalKey, childSchema: "nullable_boolean", suppress: true, capture: "none" };
          case "tools":
            return { canonicalKey, childSchema: "responses_tools_array", suppress: false, capture: "none" };
          case "tool_choice":
            return { canonicalKey, childSchema: "responses_tool_choice", suppress: false, capture: "short_exact" };
          case "parallel_tool_calls":
            return { canonicalKey, childSchema: "nullable_boolean", suppress: false, capture: "none" };
          case "truncation":
            return { canonicalKey, childSchema: "responses_truncation", suppress: false, capture: "short_exact" };
          default:
            this.fail("disallowed_field", `Field "${rawKey}" is not allowed`);
        }
      }

      case "responses_stream_options": {
        const canonicalKey = lookup(RESPONSES_STREAM_OPTIONS_KEYS, "responses stream_options");
        return { canonicalKey, childSchema: "boolean", suppress: false, capture: "none" };
      }

      case "responses_text": {
        const canonicalKey = lookup(RESPONSES_TEXT_KEYS, "responses text");
        if (canonicalKey === "format") {
          return { canonicalKey, childSchema: "responses_text_format", suppress: false, capture: "none" };
        }
        return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "short_exact" };
      }

      case "responses_text_format": {
        const canonicalKey = lookup(RESPONSES_TEXT_FORMAT_KEYS, "responses text.format");
        switch (canonicalKey) {
          case "type":
            return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "short_exact" };
          case "name":
            return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "none" };
          case "description":
            return { canonicalKey, childSchema: "string", suppress: false, capture: "none" };
          case "schema":
            return { canonicalKey, childSchema: "freeform_object", suppress: false, capture: "none" };
          case "strict":
            return { canonicalKey, childSchema: "nullable_boolean", suppress: false, capture: "none" };
          default:
            this.fail("disallowed_field", `Field "${rawKey}" is not allowed`);
        }
      }

      case "responses_reasoning": {
        const canonicalKey = lookup(RESPONSES_REASONING_KEYS, "responses reasoning");
        return { canonicalKey, childSchema: "nullable_string", suppress: false, capture: "short_exact" };
      }

      case "responses_tool": {
        const canonicalKey = lookup(RESPONSES_TOOL_KEYS, "responses tool");
        switch (canonicalKey) {
          case "type":
            return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "short_exact" };
          case "name":
            return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "none" };
          case "description":
            return { canonicalKey, childSchema: "nullable_string", suppress: false, capture: "text_content" };
          case "parameters":
            return { canonicalKey, childSchema: "nullable_freeform_object", suppress: false, capture: "none" };
          case "strict":
            return { canonicalKey, childSchema: "nullable_boolean", suppress: false, capture: "none" };
          default:
            this.fail("disallowed_field", `Field "${rawKey}" is not allowed`);
        }
      }

      case "responses_tool_choice": {
        const canonicalKey = lookup(RESPONSES_TOOL_CHOICE_OBJECT_KEYS, "responses tool_choice");
        return {
          canonicalKey,
          childSchema: "non_empty_string",
          suppress: false,
          capture: canonicalKey === "type" ? "short_exact" : "none",
        };
      }

      case "responses_input_item": {
        const canonicalKey = lookup(RESPONSES_INPUT_ITEM_KEYS, "responses input item");
        switch (canonicalKey) {
          case "type":
          case "role":
            return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "short_exact" };
          case "content":
            return {
              canonicalKey,
              childSchema: "responses_content_parts_or_string",
              suppress: false,
              capture: frame.isSystemMessage ? "system_text_content" : "text_content",
            };
          case "output":
            return {
              canonicalKey,
              childSchema: "responses_content_parts_or_string",
              suppress: false,
              capture: "text_content",
            };
          case "summary":
            return { canonicalKey, childSchema: "responses_reasoning_summary_array", suppress: false, capture: "none" };
          case "encrypted_content":
            // Verbatim passthrough for multi-turn OpenAI Responses reasoning items!
            return { canonicalKey, childSchema: "nullable_string", suppress: false, capture: "text_content" };
          case "id":
          case "status":
          case "call_id":
          case "name":
            return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "none" };
          case "arguments":
            return { canonicalKey, childSchema: "string", suppress: false, capture: "text_content" };
          default:
            this.fail("disallowed_field", `Field "${rawKey}" is not allowed`);
        }
      }

      case "responses_content_part": {
        const canonicalKey = lookup(RESPONSES_CONTENT_PART_KEYS, "responses content part");
        switch (canonicalKey) {
          case "type":
          case "detail":
            return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "short_exact" };
          case "text":
          case "refusal":
            return {
              canonicalKey,
              childSchema: "string",
              suppress: false,
              capture: frame.isSystemMessage ? "system_text_content" : "text_content",
            };
          case "image_url":
            return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "base64_image_url" };
          case "annotations":
            return { canonicalKey, childSchema: "freeform_array", suppress: false, capture: "none" };
          default:
            this.fail("disallowed_field", `Field "${rawKey}" is not allowed`);
        }
      }

      case "responses_reasoning_summary_item": {
        const canonicalKey = lookup(
          RESPONSES_REASONING_SUMMARY_KEYS,
          "responses reasoning summary item",
        );
        return {
          canonicalKey,
          childSchema: canonicalKey === "type" ? "non_empty_string" : "string",
          suppress: false,
          capture: canonicalKey === "type" ? "short_exact" : "text_content",
        };
      }

      // ======================== ANTHROPIC MESSAGES (SAFE UNION) ========================
      case "anthropic_root": {
        const canonicalKey = lookup(ANTHROPIC_ROOT_UNION_KEYS, "anthropic messages request");
        switch (canonicalKey) {
          case "model":
            // O(1) Streaming model:provider rewrite: suppress raw model & emit upstream_model_id at root `}`!
            return { canonicalKey, childSchema: "non_empty_string", suppress: true, capture: "short_exact" };
          case "messages":
            return { canonicalKey, childSchema: "anthropic_messages_array", suppress: false, capture: "none" };
          case "system":
            return { canonicalKey, childSchema: "anthropic_system", suppress: false, capture: "system_text_content" };
          case "max_tokens":
            return { canonicalKey, childSchema: "positive_int", suppress: false, capture: "none" };
          case "temperature":
          case "top_p":
            return { canonicalKey, childSchema: "number", suppress: false, capture: "none" };
          case "top_k":
            return { canonicalKey, childSchema: "non_neg_int", suppress: false, capture: "none" };
          case "stop_sequences":
            return { canonicalKey, childSchema: "string_array", suppress: false, capture: "none" };
          case "stream":
            return { canonicalKey, childSchema: "boolean", suppress: false, capture: "none" };
          case "thinking":
            // Gated against triplet PolicyProfile at root closure!
            return { canonicalKey, childSchema: "anthropic_thinking_config", suppress: false, capture: "none" };
          case "tools":
            return { canonicalKey, childSchema: "anthropic_tools_array", suppress: false, capture: "none" };
          case "tool_choice":
            return { canonicalKey, childSchema: "anthropic_tool_choice", suppress: false, capture: "none" };
          default:
            this.fail("disallowed_field", `Field "${rawKey}" is not allowed`);
        }
      }

      case "anthropic_system_block": {
        const canonicalKey = lookup(ANTHROPIC_SYSTEM_BLOCK_KEYS, "anthropic system block");
        switch (canonicalKey) {
          case "type":
            return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "short_exact" };
          case "text":
            return { canonicalKey, childSchema: "string", suppress: false, capture: "system_text_content" };
          case "cache_control":
            this.sawCacheControl = true;
            return { canonicalKey, childSchema: "anthropic_cache_control", suppress: false, capture: "none" };
          default:
            this.fail("disallowed_field", `Field "${rawKey}" is not allowed`);
        }
      }

      case "anthropic_message": {
        const canonicalKey = lookup(ANTHROPIC_MESSAGE_KEYS, "anthropic message");
        if (canonicalKey === "role") {
          return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "short_exact" };
        }
        return { canonicalKey, childSchema: "anthropic_message_content", suppress: false, capture: "text_content" };
      }

      case "anthropic_content_block": {
        const canonicalKey = lookup(ANTHROPIC_CONTENT_BLOCK_KEYS, "anthropic content block");
        switch (canonicalKey) {
          case "type":
            return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "short_exact" };
          case "text":
          case "thinking":
          case "signature":
          case "data":
            // thinking, signature, and redacted_thinking.data pass through verbatim untouched!
            return { canonicalKey, childSchema: "string", suppress: false, capture: "text_content" };
          case "id":
          case "name":
          case "tool_use_id":
            return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "none" };
          case "source":
            return { canonicalKey, childSchema: "anthropic_image_source", suppress: false, capture: "none" };
          case "input":
            return { canonicalKey, childSchema: "freeform_object", suppress: false, capture: "none" };
          case "content":
            return { canonicalKey, childSchema: "anthropic_tool_result_content", suppress: false, capture: "text_content" };
          case "is_error":
            return { canonicalKey, childSchema: "boolean", suppress: false, capture: "none" };
          case "cache_control":
            this.sawCacheControl = true;
            return { canonicalKey, childSchema: "anthropic_cache_control", suppress: false, capture: "none" };
          default:
            this.fail("disallowed_field", `Field "${rawKey}" is not allowed`);
        }
      }

      case "anthropic_tool_result_block": {
        const canonicalKey = lookup(
          ANTHROPIC_TOOL_RESULT_BLOCK_KEYS,
          "anthropic tool_result content block",
        );
        switch (canonicalKey) {
          case "type":
            return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "short_exact" };
          case "text":
            return { canonicalKey, childSchema: "string", suppress: false, capture: "text_content" };
          case "source":
            return { canonicalKey, childSchema: "anthropic_image_source", suppress: false, capture: "none" };
          case "cache_control":
            this.sawCacheControl = true;
            return { canonicalKey, childSchema: "anthropic_cache_control", suppress: false, capture: "none" };
          default:
            this.fail("disallowed_field", `Field "${rawKey}" is not allowed`);
        }
      }

      case "anthropic_image_source": {
        const canonicalKey = lookup(ANTHROPIC_IMAGE_SOURCE_KEYS, "anthropic image source");
        if (canonicalKey === "data") {
          return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "base64_data" };
        }
        return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "short_exact" };
      }

      case "anthropic_cache_control": {
        const canonicalKey = lookup(ANTHROPIC_CACHE_CONTROL_KEYS, "anthropic cache_control");
        return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "short_exact" };
      }

      case "anthropic_thinking_config": {
        const canonicalKey = lookup(ANTHROPIC_THINKING_CONFIG_KEYS, "anthropic thinking config");
        if (canonicalKey === "type") {
          return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "short_exact" };
        }
        return { canonicalKey, childSchema: "positive_int", suppress: false, capture: "none" };
      }

      case "anthropic_tool": {
        const canonicalKey = lookup(ANTHROPIC_TOOL_KEYS, "anthropic tool");
        switch (canonicalKey) {
          case "type":
            return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "short_exact" };
          case "name":
            return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "none" };
          case "description":
            return { canonicalKey, childSchema: "string", suppress: false, capture: "text_content" };
          case "input_schema":
            return { canonicalKey, childSchema: "freeform_object", suppress: false, capture: "none" };
          case "cache_control":
            this.sawCacheControl = true;
            return { canonicalKey, childSchema: "anthropic_cache_control", suppress: false, capture: "none" };
          default:
            this.fail("disallowed_field", `Field "${rawKey}" is not allowed`);
        }
      }

      case "anthropic_tool_choice": {
        const canonicalKey = lookup(ANTHROPIC_TOOL_CHOICE_KEYS, "anthropic tool_choice");
        switch (canonicalKey) {
          case "type":
            return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "short_exact" };
          case "name":
            return { canonicalKey, childSchema: "non_empty_string", suppress: false, capture: "none" };
          case "disable_parallel_tool_use":
            return { canonicalKey, childSchema: "boolean", suppress: false, capture: "none" };
          default:
            this.fail("disallowed_field", `Field "${rawKey}" is not allowed`);
        }
      }

      default:
        this.fail("invalid_type", `Unexpected object key "${rawKey}" in schema ${frame.schema}`);
    }
  }

  private assertSchemaAllowsObject(schema: SchemaKind): void {
    switch (schema) {
      case "chat_root":
      case "responses_root":
      case "anthropic_root":
      case "freeform_value":
      case "freeform_object":
      case "nullable_freeform_object":
      case "chat_message":
      case "chat_content_block":
      case "chat_image_url":
      case "chat_tool_call":
      case "chat_tool_call_function":
      case "chat_tool":
      case "chat_tool_function":
      case "chat_tool_choice":
      case "chat_tool_choice_function":
      case "chat_response_format":
      case "chat_json_schema":
      case "chat_stream_options":
      case "chat_thinking_toggle":
      case "responses_input_item":
      case "responses_content_part":
      case "responses_reasoning_summary_item":
      case "responses_text":
      case "responses_text_format":
      case "responses_reasoning":
      case "responses_stream_options":
      case "responses_tool":
      case "responses_tool_choice":
      case "anthropic_system_block":
      case "anthropic_message":
      case "anthropic_content_block":
      case "anthropic_tool_result_block":
      case "anthropic_image_source":
      case "anthropic_cache_control":
      case "anthropic_thinking_config":
      case "anthropic_tool":
      case "anthropic_tool_choice":
        return;
      default:
        this.fail("invalid_type", `JSON object is not allowed for schema "${schema}"`);
    }
  }

  private resolveArrayElementSchema(
    schema: SchemaKind,
    parent: ObjectFrame | ArrayFrame | null,
  ): {
    elementSchema: SchemaKind;
    elementCapture: StringCaptureKind;
    isSystemContext: boolean;
  } {
    const parentIsSystem =
      (parent?.container === "object" && Boolean(parent.isSystemMessage)) ||
      (parent?.container === "array" && parent.isSystemContext);

    switch (schema) {
      case "freeform_value":
      case "freeform_array":
        return { elementSchema: "freeform_value", elementCapture: "none", isSystemContext: false };
      case "string_array":
      case "string_or_string_array_or_null":
        return { elementSchema: "string", elementCapture: "none", isSystemContext: false };
      case "text_only_modality_array":
        return { elementSchema: "non_empty_string", elementCapture: "short_exact", isSystemContext: false };
      case "chat_messages_array":
        return { elementSchema: "chat_message", elementCapture: "none", isSystemContext: false };
      case "chat_message_content":
        return { elementSchema: "chat_content_block", elementCapture: "none", isSystemContext: parentIsSystem };
      case "chat_tool_calls_array":
        return { elementSchema: "chat_tool_call", elementCapture: "none", isSystemContext: false };
      case "chat_tools_array":
        return { elementSchema: "chat_tool", elementCapture: "none", isSystemContext: false };
      case "responses_input":
        return { elementSchema: "responses_input_item", elementCapture: "none", isSystemContext: false };
      case "responses_content_parts_or_string":
      case "responses_content_parts_array":
        return { elementSchema: "responses_content_part", elementCapture: "none", isSystemContext: parentIsSystem };
      case "responses_reasoning_summary_array":
        return { elementSchema: "responses_reasoning_summary_item", elementCapture: "none", isSystemContext: false };
      case "responses_tools_array":
        return { elementSchema: "responses_tool", elementCapture: "none", isSystemContext: false };
      case "anthropic_system":
        return { elementSchema: "anthropic_system_block", elementCapture: "none", isSystemContext: true };
      case "anthropic_messages_array":
        return { elementSchema: "anthropic_message", elementCapture: "none", isSystemContext: false };
      case "anthropic_message_content":
        return { elementSchema: "anthropic_content_block", elementCapture: "none", isSystemContext: false };
      case "anthropic_tool_result_content":
        return { elementSchema: "anthropic_tool_result_block", elementCapture: "none", isSystemContext: false };
      case "anthropic_tools_array":
        return { elementSchema: "anthropic_tool", elementCapture: "none", isSystemContext: false };
      default:
        this.fail("invalid_type", `JSON array is not allowed for schema "${schema}"`);
    }
  }

  private assertSchemaAllowsString(schema: SchemaKind): void {
    switch (schema) {
      case "string":
      case "non_empty_string":
      case "nullable_string":
      case "string_or_string_array_or_null":
      case "freeform_value":
      case "chat_message_content":
      case "chat_tool_choice":
      case "chat_reasoning_effort":
      case "responses_input":
      case "responses_content_parts_or_string":
      case "responses_tool_choice":
      case "responses_truncation":
      case "anthropic_system":
      case "anthropic_message_content":
      case "anthropic_tool_result_content":
        return;
      default:
        this.fail("invalid_type", `JSON string is not allowed for schema "${schema}"`);
    }
  }

  private assertSchemaAllowsNumber(schema: SchemaKind): void {
    switch (schema) {
      case "number":
      case "nullable_number":
      case "int":
      case "nullable_int":
      case "non_neg_int":
      case "nullable_non_neg_int":
      case "positive_int":
      case "nullable_positive_int":
      case "literal_one_or_null":
      case "freeform_value":
        return;
      default:
        this.fail("invalid_type", `JSON number is not allowed for schema "${schema}"`);
    }
  }

  private assertSchemaAllowsBoolean(schema: SchemaKind): void {
    switch (schema) {
      case "boolean":
      case "nullable_boolean":
      case "freeform_value":
        return;
      default:
        this.fail("invalid_type", `JSON boolean is not allowed for schema "${schema}"`);
    }
  }

  private assertSchemaAllowsNull(schema: SchemaKind): void {
    switch (schema) {
      case "nullable_string":
      case "string_or_string_array_or_null":
      case "nullable_number":
      case "nullable_int":
      case "nullable_non_neg_int":
      case "nullable_positive_int":
      case "literal_one_or_null":
      case "nullable_boolean":
      case "nullable_freeform_object":
      case "freeform_value":
      case "chat_message_content":
      case "chat_stream_options":
      case "chat_reasoning_effort":
      case "responses_reasoning":
      case "responses_stream_options":
      case "responses_truncation":
        return;
      default:
        this.fail("invalid_type", `JSON null is not allowed for schema "${schema}"`);
    }
  }

  private validateCompletedStringValue(): void {
    const schema = this.activeValueSchema;
    const val = this.activeStringBuf;
    const key = this.activeStringKey;
    const parent = this.activeStringParent;

    if (schema === "non_empty_string" && this.activeStringCharLen === 0) {
      this.fail("invalid_value", `Field "${key ?? schema}" must be a non-empty string`);
    }

    if (this.activeStringCapture === "base64_image_url") {
      if (!isValidBase64ImageDataUrlPrefix(val)) {
        this.fail(
          "disallowed_image_url",
          'image_url must be an inline Base64 data URL ("data:image/<type>;base64,...")',
        );
      }
      return;
    }

    if (
      parent?.container === "object" &&
      parent.schema === "responses_input_item" &&
      key === "content"
    ) {
      parent.sawStringContent = true;
    }

    if (this.activeStringCapture !== "short_exact") {
      return;
    }

    if (this.activeStringCharLen > 256) {
      this.fail(
        "invalid_value",
        `Field "${key ?? schema}" exceeds maximum identifier length of 256 characters`,
      );
    }

    if (parent?.container === "object") {
      switch (parent.schema) {
        case "chat_root":
          if (key === "model") {
            this.onRootModelDecoded(val);
          } else if (key === "reasoning_effort") {
            if (!CHAT_REASONING_EFFORT_UNION_VALUES.has(val)) {
              this.fail("invalid_value", `Invalid reasoning_effort "${val}"`);
            }
            this.reasoningEffortValue = val;
          } else if (key === "tool_choice") {
            if (!CHAT_TOOL_CHOICE_STRINGS.has(val)) {
              this.fail("invalid_value", `Invalid tool_choice "${val}"`);
            }
          }
          break;

        case "chat_thinking_toggle":
          if (key === "type") {
            if (!CHAT_THINKING_TOGGLE_TYPES.has(val)) {
              this.fail(
                "invalid_value",
                `Invalid chat thinking.type "${val}"; expected "enabled" or "disabled"`,
              );
            }
            parent.discType = val;
          }
          break;

        case "chat_message":
          if (key === "role") {
            if (!CHAT_MESSAGE_ROLES.has(val)) {
              this.fail("invalid_value", `Invalid chat message role "${val}"`);
            }
            parent.roleValue = val;
            if (val === "system" || val === "developer") {
              parent.isSystemMessage = true;
            }
          }
          break;

        case "chat_content_block":
          if (key === "type") {
            if (val !== "text" && val !== "image_url") {
              this.fail("disallowed_content_block", `Chat content block type "${val}" is not allowed`);
            }
            parent.discType = val;
          }
          break;

        case "chat_image_url":
          if (key === "detail" && !IMAGE_DETAIL_VALUES.has(val)) {
            this.fail("invalid_value", `Invalid image_url.detail "${val}"`);
          }
          break;

        case "chat_tool_call":
        case "chat_tool":
        case "chat_tool_choice":
          if (key === "type") {
            if (val !== "function") {
              this.fail("disallowed_tool_type", `Tool type "${val}" is not allowed; only "function" is permitted`);
            }
            parent.discType = val;
          }
          break;

        case "chat_response_format":
          if (key === "type") {
            if (val !== "text" && val !== "json_object" && val !== "json_schema") {
              this.fail("invalid_value", `Invalid response_format.type "${val}"`);
            }
            parent.discType = val;
          }
          break;

        // OpenAI Responses
        case "responses_root":
          if (key === "model") {
            this.onRootModelDecoded(val);
          } else if (key === "tool_choice") {
            if (!CHAT_TOOL_CHOICE_STRINGS.has(val)) {
              this.fail("invalid_value", `Invalid responses tool_choice "${val}"`);
            }
          } else if (key === "truncation") {
            if (!RESPONSES_TRUNCATION_VALUES.has(val)) {
              this.fail("invalid_value", `Invalid responses truncation "${val}"`);
            }
          }
          break;

        case "responses_text":
          if (key === "verbosity" && !RESPONSES_VERBOSITY_VALUES.has(val)) {
            this.fail("invalid_value", `Invalid responses text.verbosity "${val}"`);
          }
          break;

        case "responses_text_format":
          if (key === "type") {
            if (val !== "text" && val !== "json_object" && val !== "json_schema") {
              this.fail("invalid_value", `Invalid responses text.format.type "${val}"`);
            }
            parent.discType = val;
          }
          break;

        case "responses_reasoning":
          if (key === "effort") {
            if (!CHAT_REASONING_EFFORT_UNION_VALUES.has(val)) {
              this.fail("invalid_value", `Invalid responses reasoning.effort "${val}"`);
            }
            this.reasoningEffortValue = val;
          } else if (key === "summary" && !RESPONSES_REASONING_SUMMARY_VALUES.has(val)) {
            this.fail("invalid_value", `Invalid responses reasoning.summary "${val}"`);
          }
          break;

        case "responses_tool":
        case "responses_tool_choice":
          if (key === "type") {
            if (val !== "function") {
              this.fail(
                "disallowed_tool_type",
                `Responses tool type "${val}" is forbidden; only client "function" tools are allowed`,
              );
            }
            parent.discType = val;
          }
          break;

        case "responses_input_item":
          if (key === "type") {
            if (!RESPONSES_INPUT_ITEM_TYPES.has(val)) {
              this.fail("disallowed_input_item", `Responses input item type "${val}" is not allowed`);
            }
            parent.discType = val;
          } else if (key === "role") {
            if (!RESPONSES_MESSAGE_ROLES.has(val)) {
              this.fail("invalid_value", `Invalid responses message role "${val}"`);
            }
            parent.roleValue = val;
            if (val === "system" || val === "developer") {
              parent.isSystemMessage = true;
            }
          }
          break;

        case "responses_content_part":
          if (key === "type") {
            if (!RESPONSES_CONTENT_PART_TYPES.has(val)) {
              this.fail("disallowed_content_block", `Responses content part type "${val}" is not allowed`);
            }
            parent.discType = val;
          } else if (key === "detail" && !IMAGE_DETAIL_VALUES.has(val)) {
            this.fail("invalid_value", `Invalid responses input_image.detail "${val}"`);
          }
          break;

        case "responses_reasoning_summary_item":
          if (key === "type") {
            if (val !== "summary_text") {
              this.fail("invalid_value", `Invalid reasoning summary item type "${val}"`);
            }
            parent.discType = val;
          }
          break;

        // Anthropic Messages
        case "anthropic_root":
          if (key === "model") {
            this.onRootModelDecoded(val);
          }
          break;

        case "anthropic_system_block":
          if (key === "type") {
            if (val !== "text") {
              this.fail("disallowed_content_block", `Anthropic system block type "${val}" is not allowed`);
            }
            parent.discType = val;
          }
          break;

        case "anthropic_message":
          if (key === "role") {
            if (!ANTHROPIC_MESSAGE_ROLES.has(val)) {
              this.fail("invalid_value", `Invalid Anthropic message role "${val}"`);
            }
            parent.roleValue = val;
          }
          break;

        case "anthropic_content_block":
          if (key === "type") {
            if (!ANTHROPIC_CONTENT_BLOCK_TYPES.has(val)) {
              this.fail("disallowed_content_block", `Anthropic content block type "${val}" is not allowed`);
            }
            parent.discType = val;
          }
          break;

        case "anthropic_tool_result_block":
          if (key === "type") {
            if (val !== "text" && val !== "image") {
              this.fail(
                "disallowed_content_block",
                `Anthropic tool_result block type "${val}" is not allowed`,
              );
            }
            parent.discType = val;
          }
          break;

        case "anthropic_image_source":
          if (key === "type") {
            if (val !== "base64") {
              this.fail(
                "disallowed_image_source",
                `Anthropic image source type "${val}" is not allowed; only inline "base64" is permitted`,
              );
            }
            parent.discType = val;
          } else if (key === "media_type") {
            if (!ANTHROPIC_IMAGE_MEDIA_TYPES.has(val)) {
              this.fail("invalid_value", `Unsupported Anthropic image media_type "${val}"`);
            }
          }
          break;

        case "anthropic_cache_control":
          if (key === "type") {
            if (val !== "ephemeral") {
              this.fail("invalid_value", `Invalid cache_control.type "${val}"`);
            }
            parent.discType = val;
          } else if (key === "ttl") {
            // ONLY standard 5m cache TTL allowed in Alpha; strictly reject 1h (2x variable pricing)!
            if (val !== "5m") {
              this.fail(
                "disallowed_variable_price_param",
                `cache_control.ttl "${val}" is forbidden in Alpha; only standard 5m cache is permitted`,
              );
            }
            parent.ttlValue = val;
          }
          break;

        case "anthropic_thinking_config":
          if (key === "type") {
            if (!ANTHROPIC_THINKING_CONFIG_TYPES.has(val)) {
              this.fail("invalid_value", `Invalid Anthropic thinking.type "${val}"`);
            }
            parent.discType = val;
          }
          break;

        case "anthropic_tool":
          if (key === "type") {
            if (val !== "custom") {
              this.fail(
                "disallowed_tool_type",
                `Anthropic server tool type "${val}" is forbidden; only custom client tools are allowed`,
              );
            }
            parent.discType = val;
          }
          break;

        case "anthropic_tool_choice":
          if (key === "type") {
            if (!ANTHROPIC_TOOL_CHOICE_TYPES.has(val)) {
              this.fail("invalid_value", `Invalid Anthropic tool_choice.type "${val}"`);
            }
            parent.discType = val;
          }
          break;

        default:
          break;
      }
    } else if (parent?.container === "array" && parent.schema === "text_only_modality_array") {
      if (val !== "text") {
        this.fail(
          "disallowed_modality",
          `Modality "${val}" is forbidden in Alpha; only "text" is allowed`,
        );
      }
    }
  }

  private validateClosedArray(frame: ArrayFrame): void {
    switch (frame.schema) {
      case "chat_messages_array":
      case "anthropic_messages_array":
        if (frame.itemCount === 0) {
          this.fail("invalid_value", '"messages" must be a non-empty array');
        }
        break;
      case "text_only_modality_array":
        if (frame.itemCount === 0) {
          this.fail("invalid_value", '"modalities" must be a non-empty array');
        }
        break;
      default:
        break;
    }
  }

  private assertKeysSubset(
    seen: Set<string>,
    allowed: readonly string[],
    required: readonly string[],
    label: string,
  ): void {
    const allowedSet = new Set(allowed);
    for (const k of seen) {
      if (!allowedSet.has(k)) {
        this.fail("disallowed_field", `Field "${k}" is not allowed on ${label}`);
      }
    }
    for (const req of required) {
      if (!seen.has(req)) {
        this.fail("missing_required_field", `Missing required field "${req}" on ${label}`);
      }
    }
  }

  /**
   * Executes O(1) triplet PolicyProfile(wire_endpoint, provider, model_family)
   * intersection validation at root `}` closure (crucial for trailing `model` in 100 MB bodies!)
   * and emits rewritten `"model":"<upstream_model_id>"` plus ONLY that triplet's `forced_overrides`.
   */
  private async finalizeRootObject(frame: ObjectFrame): Promise<void> {
    const seen = frame.seenKeys;
    if (!seen.has("model") || !this.rawModel || !this.resolvedRoute) {
      this.fail("missing_required_field", 'Missing required field "model"');
    }

    const { profile, upstreamModelId } = this.resolvedRoute;

    // 1. O(1) Triplet root-key intersection check
    const allowedRootSet = new Set(profile.allowed_root_keys);
    for (const k of seen) {
      if (!allowedRootSet.has(k)) {
        this.fail(
          "disallowed_field",
          `Field "${k}" is not allowed by triplet policy profile "${profile.profile_id}"`,
        );
      }
    }
    for (const req of profile.required_root_keys) {
      if (!seen.has(req)) {
        this.fail(
          "missing_required_field",
          `Missing required field "${req}" for policy profile "${profile.profile_id}"`,
        );
      }
    }

    // 2. O(1) Compact control-flag intersection checks
    if (this.reasoningEffortValue !== undefined) {
      if (
        !profile.allowed_reasoning_effort ||
        !profile.allowed_reasoning_effort.includes(this.reasoningEffortValue)
      ) {
        this.fail(
          "invalid_value",
          `Reasoning effort "${this.reasoningEffortValue}" is not allowed by policy profile "${profile.profile_id}"`,
        );
      }
    }

    if (this.sawMessageReasoningContent && !profile.allow_message_reasoning_content) {
      this.fail(
        "disallowed_field",
        `Message field "reasoning_content" is not allowed by policy profile "${profile.profile_id}"`,
      );
    }

    if (this.sawCacheControl && !profile.allow_cache_control_5m) {
      this.fail(
        "disallowed_field",
        `Field "cache_control" is not allowed by policy profile "${profile.profile_id}"`,
      );
    }

    if (this.anthropicBetaFlags.length > 0) {
      validateAnthropicBetaFlags(this.anthropicBetaFlags, profile);
    }

    // 3. Emit rewritten `"model":"<upstream_model_id>"` and triplet-conditional `forced_overrides`
    if (!frame.suppressOutput) {
      const modelPrefix = frame.emittedCount > 0 ? "," : "";
      await this.emitAscii(`${modelPrefix}"model":"`);
      await this.emitUtf8String(escapeCanonicalJsonStringSegment(upstreamModelId));
      await this.emitAscii('"');
      frame.emittedCount += 1;

      // Conditional `store: false` ONLY for triplets declaring `forced_overrides.store === false` (NEVER DeepSeek/GLM/Kimi/MiniMax/Anthropic!)
      if (profile.forced_overrides.store === false) {
        await this.emitAscii(',"store":false');
        frame.emittedCount += 1;
      }

      // Conditional `stream_options.include_usage: true` ONLY when triplet enables it AND `stream === true` (NEVER /v1/responses or Anthropic!)
      if (
        profile.forced_overrides.stream_options_include_usage_when_streaming &&
        this.streamFlag
      ) {
        await this.emitAscii(',"stream_options":{"include_usage":true}');
        frame.emittedCount += 1;
      }
    }
  }

  private async validateAndFinalizeClosedObject(frame: ObjectFrame): Promise<void> {
    const seen = frame.seenKeys;

    switch (frame.schema) {
      case "chat_root":
      case "responses_root":
      case "anthropic_root":
        await this.finalizeRootObject(frame);
        break;

      case "chat_thinking_toggle":
        this.assertKeysSubset(seen, ["type"], ["type"], "chat thinking toggle");
        break;

      case "chat_message":
        if (!seen.has("role")) {
          this.fail("missing_required_field", 'Missing required field "role" in chat message');
        }
        break;

      case "chat_content_block":
        if (frame.discType === "text") {
          this.assertKeysSubset(seen, ["type", "text"], ["type", "text"], 'chat content block "text"');
        } else if (frame.discType === "image_url") {
          this.assertKeysSubset(
            seen,
            ["type", "image_url"],
            ["type", "image_url"],
            'chat content block "image_url"',
          );
        } else {
          this.fail("missing_required_field", 'Missing required field "type" in chat content block');
        }
        break;

      case "chat_image_url":
        if (!seen.has("url")) {
          this.fail("missing_required_field", 'Missing required field "url" in image_url');
        }
        break;

      case "chat_tool_call":
        this.assertKeysSubset(
          seen,
          ["id", "type", "function"],
          ["id", "type", "function"],
          "chat tool_call",
        );
        break;

      case "chat_tool_call_function":
        this.assertKeysSubset(
          seen,
          ["name", "arguments"],
          ["name", "arguments"],
          "chat tool_call.function",
        );
        break;

      case "chat_tool":
        this.assertKeysSubset(seen, ["type", "function"], ["type", "function"], "chat tool");
        break;

      case "chat_tool_function":
        if (!seen.has("name")) {
          this.fail("missing_required_field", 'Missing required field "name" in chat tool.function');
        }
        break;

      case "chat_tool_choice":
        this.assertKeysSubset(
          seen,
          ["type", "function"],
          ["type", "function"],
          "chat tool_choice object",
        );
        break;

      case "chat_tool_choice_function":
        if (!seen.has("name")) {
          this.fail("missing_required_field", 'Missing required field "name" in tool_choice.function');
        }
        break;

      case "chat_response_format":
        if (frame.discType === "json_schema") {
          this.assertKeysSubset(
            seen,
            ["type", "json_schema"],
            ["type", "json_schema"],
            'response_format "json_schema"',
          );
        } else if (frame.discType === "text" || frame.discType === "json_object") {
          this.assertKeysSubset(seen, ["type"], ["type"], `response_format "${frame.discType}"`);
        } else {
          this.fail("missing_required_field", 'Missing required field "type" in response_format');
        }
        break;

      case "chat_json_schema":
        if (!seen.has("name")) {
          this.fail("missing_required_field", 'Missing required field "name" in response_format.json_schema');
        }
        break;

      // OpenAI Responses sub-objects
      case "responses_text_format":
        if (frame.discType === "json_schema") {
          this.assertKeysSubset(
            seen,
            ["type", "name", "description", "schema", "strict"],
            ["type", "name"],
            'responses text.format "json_schema"',
          );
        } else if (frame.discType === "text" || frame.discType === "json_object") {
          this.assertKeysSubset(seen, ["type"], ["type"], `responses text.format "${frame.discType}"`);
        } else {
          this.fail("missing_required_field", 'Missing required field "type" in responses text.format');
        }
        break;

      case "responses_tool":
        this.assertKeysSubset(
          seen,
          ["type", "name", "description", "parameters", "strict"],
          ["type", "name"],
          "responses function tool",
        );
        break;

      case "responses_tool_choice":
        this.assertKeysSubset(
          seen,
          ["type", "name"],
          ["type", "name"],
          "responses tool_choice object",
        );
        break;

      case "responses_input_item": {
        const effectiveType = frame.discType ?? (seen.has("role") ? "message" : undefined);
        if (effectiveType === "message") {
          this.assertKeysSubset(
            seen,
            ["type", "role", "content", "id", "status"],
            ["role", "content"],
            'responses input item "message"',
          );
          if (frame.sawReasoningTextPart) {
            this.fail(
              "disallowed_content_block",
              '"reasoning_text" content part is only allowed inside type="reasoning" items',
            );
          }
        } else if (effectiveType === "function_call") {
          this.assertKeysSubset(
            seen,
            ["type", "call_id", "name", "arguments", "id", "status"],
            ["type", "call_id", "name", "arguments"],
            'responses input item "function_call"',
          );
        } else if (effectiveType === "function_call_output") {
          this.assertKeysSubset(
            seen,
            ["type", "call_id", "output", "id", "status"],
            ["type", "call_id", "output"],
            'responses input item "function_call_output"',
          );
          if (frame.sawReasoningTextPart) {
            this.fail(
              "disallowed_content_block",
              '"reasoning_text" is not allowed inside function_call_output',
            );
          }
        } else if (effectiveType === "reasoning") {
          // Multi-turn reasoning passthrough: allows encrypted_content, summary, content, id, status untouched!
          this.assertKeysSubset(
            seen,
            ["type", "id", "summary", "content", "encrypted_content", "status"],
            ["type"],
            'responses input item "reasoning"',
          );
          if (frame.sawMessageContentPart || frame.sawStringContent) {
            this.fail(
              "disallowed_content_block",
              'Message content parts or string content are not allowed inside type="reasoning" items',
            );
          }
        } else {
          this.fail(
            "missing_required_field",
            'Responses input item requires valid "type" (or "role" for message)',
          );
        }
        break;
      }

      case "responses_content_part": {
        const partType = frame.discType;
        const grandparent = this.stack[this.stack.length - 3];
        if (partType === "input_text" || partType === "text") {
          this.assertKeysSubset(seen, ["type", "text"], ["type", "text"], `responses part "${partType}"`);
          if (grandparent?.container === "object" && grandparent.schema === "responses_input_item") {
            grandparent.sawMessageContentPart = true;
          }
        } else if (partType === "output_text") {
          this.assertKeysSubset(
            seen,
            ["type", "text", "annotations"],
            ["type", "text"],
            'responses part "output_text"',
          );
          if (grandparent?.container === "object" && grandparent.schema === "responses_input_item") {
            grandparent.sawMessageContentPart = true;
          }
        } else if (partType === "refusal") {
          this.assertKeysSubset(
            seen,
            ["type", "refusal"],
            ["type", "refusal"],
            'responses part "refusal"',
          );
          if (grandparent?.container === "object" && grandparent.schema === "responses_input_item") {
            grandparent.sawMessageContentPart = true;
          }
        } else if (partType === "input_image") {
          this.assertKeysSubset(
            seen,
            ["type", "image_url", "detail"],
            ["type", "image_url"],
            'responses part "input_image"',
          );
          if (grandparent?.container === "object" && grandparent.schema === "responses_input_item") {
            grandparent.sawMessageContentPart = true;
          }
        } else if (partType === "reasoning_text") {
          this.assertKeysSubset(
            seen,
            ["type", "text"],
            ["type", "text"],
            'responses part "reasoning_text"',
          );
          if (grandparent?.container === "object" && grandparent.schema === "responses_input_item") {
            grandparent.sawReasoningTextPart = true;
          }
        } else {
          this.fail("missing_required_field", 'Missing required field "type" in responses content part');
        }
        break;
      }

      case "responses_reasoning_summary_item":
        this.assertKeysSubset(
          seen,
          ["type", "text"],
          ["type", "text"],
          "responses reasoning summary item",
        );
        break;

      // Anthropic sub-objects
      case "anthropic_system_block":
        this.assertKeysSubset(
          seen,
          ["type", "text", "cache_control"],
          ["type", "text"],
          "anthropic system block",
        );
        break;

      case "anthropic_message":
        this.assertKeysSubset(seen, ["role", "content"], ["role", "content"], "anthropic message");
        break;

      case "anthropic_content_block": {
        switch (frame.discType) {
          case "text":
            this.assertKeysSubset(
              seen,
              ["type", "text", "cache_control"],
              ["type", "text"],
              'anthropic content block "text"',
            );
            break;
          case "image":
            this.assertKeysSubset(
              seen,
              ["type", "source", "cache_control"],
              ["type", "source"],
              'anthropic content block "image"',
            );
            break;
          case "tool_use":
            this.assertKeysSubset(
              seen,
              ["type", "id", "name", "input", "cache_control"],
              ["type", "id", "name", "input"],
              'anthropic content block "tool_use"',
            );
            break;
          case "tool_result":
            this.assertKeysSubset(
              seen,
              ["type", "tool_use_id", "content", "is_error", "cache_control"],
              ["type", "tool_use_id"],
              'anthropic content block "tool_result"',
            );
            break;
          case "thinking":
            // Verbatim untouched passthrough!
            this.assertKeysSubset(
              seen,
              ["type", "thinking", "signature"],
              ["type", "thinking", "signature"],
              'anthropic content block "thinking"',
            );
            break;
          case "redacted_thinking":
            // Verbatim untouched passthrough!
            this.assertKeysSubset(
              seen,
              ["type", "data"],
              ["type", "data"],
              'anthropic content block "redacted_thinking"',
            );
            break;
          default:
            this.fail("missing_required_field", 'Missing required field "type" in anthropic content block');
        }
        break;
      }

      case "anthropic_tool_result_block":
        if (frame.discType === "text") {
          this.assertKeysSubset(
            seen,
            ["type", "text", "cache_control"],
            ["type", "text"],
            'anthropic tool_result block "text"',
          );
        } else if (frame.discType === "image") {
          this.assertKeysSubset(
            seen,
            ["type", "source", "cache_control"],
            ["type", "source"],
            'anthropic tool_result block "image"',
          );
        } else {
          this.fail(
            "missing_required_field",
            'Missing required field "type" in anthropic tool_result block',
          );
        }
        break;

      case "anthropic_image_source":
        this.assertKeysSubset(
          seen,
          ["type", "media_type", "data"],
          ["type", "media_type", "data"],
          "anthropic image source",
        );
        break;

      case "anthropic_cache_control":
        this.assertKeysSubset(
          seen,
          ["type", "ttl"],
          ["type"],
          "anthropic cache_control",
        );
        break;

      case "anthropic_thinking_config":
        if (frame.discType === "enabled") {
          this.assertKeysSubset(
            seen,
            ["type", "budget_tokens"],
            ["type", "budget_tokens"],
            'anthropic thinking "enabled"',
          );
        } else if (frame.discType === "disabled" || frame.discType === "adaptive") {
          this.assertKeysSubset(
            seen,
            ["type"],
            ["type"],
            `anthropic thinking "${frame.discType}"`,
          );
        } else {
          this.fail("missing_required_field", 'Missing required field "type" in anthropic thinking');
        }
        break;

      case "anthropic_tool":
        this.assertKeysSubset(
          seen,
          ["type", "name", "description", "input_schema", "cache_control"],
          ["name", "input_schema"],
          "anthropic tool",
        );
        break;

      case "anthropic_tool_choice":
        if (frame.discType === "tool") {
          this.assertKeysSubset(
            seen,
            ["type", "name", "disable_parallel_tool_use"],
            ["type", "name"],
            'anthropic tool_choice "tool"',
          );
        } else if (
          frame.discType === "auto" ||
          frame.discType === "any" ||
          frame.discType === "none"
        ) {
          this.assertKeysSubset(
            seen,
            ["type", "disable_parallel_tool_use"],
            ["type"],
            `anthropic tool_choice "${frame.discType}"`,
          );
        } else {
          this.fail("missing_required_field", 'Missing required field "type" in anthropic tool_choice');
        }
        break;

      default:
        break;
    }
  }

  private async emitDecodedStringSegment(segment: string): Promise<void> {
    if (segment.length === 0) return;

    if (this.stringMode === "key") {
      if (this.keyBuf.length + segment.length > MAX_KEY_LENGTH) {
        this.fail("key_too_long", `JSON object key exceeds max ${MAX_KEY_LENGTH} characters`);
      }
      this.keyBuf += segment;
      return;
    }

    this.activeStringCharLen += segment.length;

    // Metadata UTF-8 byte accounting & selective small-string capture (NEVER buffers large payloads!)
    switch (this.activeStringCapture) {
      case "short_exact":
        if (this.activeStringBuf.length < 256) {
          this.activeStringBuf += segment.slice(0, 256 - this.activeStringBuf.length);
        }
        break;
      case "base64_image_url":
        if (this.activeStringBuf.length < 64) {
          this.activeStringBuf += segment.slice(0, 64 - this.activeStringBuf.length);
        }
        this.mediaBase64Bytes += utf8ByteLength(segment);
        break;
      case "base64_data":
        this.mediaBase64Bytes += utf8ByteLength(segment);
        break;
      case "text_content":
        this.textBytes += utf8ByteLength(segment);
        break;
      case "system_text_content":
        this.textBytes += utf8ByteLength(segment);
        this.hashSystemPromptSegment(segment);
        break;
      case "none":
        break;
    }

    if (!this.activeValueSuppress) {
      await this.emitUtf8String(escapeCanonicalJsonStringSegment(segment));
    }
  }

  private async flushPendingHighSurrogate(): Promise<void> {
    if (this.pendingHighSurrogate === null) return;
    const hi = this.pendingHighSurrogate;
    this.pendingHighSurrogate = null;
    await this.emitDecodedStringSegment(String.fromCharCode(hi));
  }

  private async finalizeNumberToken(): Promise<void> {
    if (
      this.numSubState !== "zero" &&
      this.numSubState !== "int" &&
      this.numSubState !== "frac" &&
      this.numSubState !== "exp"
    ) {
      this.fail("invalid_json", `Malformed JSON number "${this.numBuf}"`);
    }

    const numVal = Number(this.numBuf);
    if (!Number.isFinite(numVal)) {
      this.fail("invalid_value", `JSON number "${this.numBuf}" is not finite`);
    }

    const schema = this.activeNumSchema;
    const isInt = Number.isInteger(numVal);
    const isSafeInt = Number.isSafeInteger(numVal);

    switch (schema) {
      case "int":
      case "nullable_int":
        if (!isInt) {
          this.fail("invalid_type", `Field "${this.activeNumKey ?? schema}" must be an integer`);
        }
        if (!isSafeInt) {
          this.fail(
            "invalid_value",
            `Field "${this.activeNumKey ?? schema}" must be a safe integer (<= ${Number.MAX_SAFE_INTEGER})`,
          );
        }
        break;
      case "non_neg_int":
      case "nullable_non_neg_int":
        if (!isSafeInt || numVal < 0) {
          this.fail(
            "invalid_value",
            `Field "${this.activeNumKey ?? schema}" must be a non-negative safe integer`,
          );
        }
        break;
      case "positive_int":
      case "nullable_positive_int":
        if (!isSafeInt || numVal <= 0) {
          this.fail(
            "invalid_value",
            `Field "${this.activeNumKey ?? schema}" must be a positive safe integer`,
          );
        }
        break;
      case "literal_one_or_null":
        if (!isSafeInt || numVal !== 1) {
          this.fail(
            "disallowed_variable_price_param",
            `Field "${this.activeNumKey ?? "n"}" must be 1 (n > 1 is forbidden in Alpha)`,
          );
        }
        break;
      default:
        break;
    }

    // Collect output token limits from root
    if (this.activeNumParent?.container === "object") {
      if (this.activeNumParent.schema === "chat_root") {
        if (this.activeNumKey === "max_completion_tokens") {
          this.maxCompletionTokens = numVal;
        } else if (this.activeNumKey === "max_tokens") {
          this.maxTokens = numVal;
        }
      } else if (
        this.activeNumParent.schema === "responses_root" &&
        this.activeNumKey === "max_output_tokens"
      ) {
        this.maxOutputTokens = numVal;
      } else if (
        this.activeNumParent.schema === "anthropic_root" &&
        this.activeNumKey === "max_tokens"
      ) {
        this.maxTokens = numVal;
      }
    }

    if (!this.activeNumSuppress) {
      const canonicalNum = Object.is(numVal, -0) ? "0" : String(numVal);
      await this.emitAscii(canonicalNum);
    }

    this.numBuf = "";
    this.lexerState = "IDLE";
    this.markValueComplete();
  }

  private async finalizeLiteralToken(): Promise<void> {
    const lit = this.litTarget;
    if (lit === "null") {
      this.assertSchemaAllowsNull(this.activeLitSchema);
    } else {
      this.assertSchemaAllowsBoolean(this.activeLitSchema);
      if (
        this.activeLitParent?.container === "object" &&
        (this.activeLitParent.schema === "chat_root" ||
          this.activeLitParent.schema === "responses_root" ||
          this.activeLitParent.schema === "anthropic_root") &&
        this.activeLitKey === "stream"
      ) {
        this.streamFlag = lit === "true";
      }
    }

    if (!this.activeLitSuppress) {
      await this.emitAscii(lit);
    }

    this.litTarget = "";
    this.litIndex = 0;
    this.lexerState = "IDLE";
    this.markValueComplete();
  }

  private async processDecodedChunk(str: string): Promise<void> {
    let i = 0;
    const len = str.length;

    while (i < len) {
      // ======================== DONE STATE (trailing garbage guard) ========================
      if (this.lexerState === "DONE") {
        while (i < len) {
          if (!isRfc8259Whitespace(str.charCodeAt(i))) {
            this.fail("trailing_garbage", "Trailing non-whitespace data after root JSON object");
          }
          i += 1;
        }
        return;
      }

      // ======================== STRING STATE (fast run scanning) ========================
      if (this.lexerState === "STRING") {
        if (this.stringSubState === "normal") {
          const runStart = i;
          while (i < len) {
            const c = str.charCodeAt(i);
            if (c === 0x22 || c === 0x5c || c < 0x20) {
              break;
            }
            i += 1;
          }
          if (i > runStart) {
            if (this.pendingHighSurrogate !== null) {
              await this.flushPendingHighSurrogate();
            }
            await this.emitDecodedStringSegment(str.slice(runStart, i));
          }
          if (i >= len) {
            continue;
          }
          const c = str.charCodeAt(i);
          i += 1;
          if (c < 0x20) {
            this.fail("invalid_json", `Unescaped control character 0x${c.toString(16)} in JSON string`);
          }
          if (c === 0x5c) {
            this.stringSubState = "escape";
            continue;
          }
          // c === '"' -> end of string
          if (this.pendingHighSurrogate !== null) {
            await this.flushPendingHighSurrogate();
          }
          if (this.stringMode === "key") {
            const top = this.stack[this.stack.length - 1];
            if (!top || top.container !== "object") {
              this.fail("invalid_json", "Unexpected object key");
            }
            const resolved = this.resolveObjectKey(top, this.keyBuf);
            top.currentKey = this.keyBuf;
            top.currentCanonicalKey = resolved.canonicalKey;
            top.currentChildSchema = resolved.childSchema;
            top.currentChildSuppress = resolved.suppress;
            top.currentChildCapture = resolved.capture;
            top.objectState = "colon";
            this.keyBuf = "";
            this.lexerState = "IDLE";
          } else {
            this.validateCompletedStringValue();
            if (!this.activeValueSuppress) {
              await this.emitAscii('"');
            }
            this.activeStringBuf = "";
            this.activeStringCharLen = 0;
            this.lexerState = "IDLE";
            this.markValueComplete();
          }
          continue;
        }

        if (this.stringSubState === "escape") {
          const esc = str.charCodeAt(i);
          i += 1;
          if (esc === 0x75) {
            // 'u' -> \uXXXX
            if (this.stringMode === "key") {
              // SECURITY HARD RULE (ADR-1 & T12): Reject ANY \uXXXX inside object keys!
              this.fail(
                "unicode_escape_in_key",
                "Unicode escape sequences (\\uXXXX) are forbidden in JSON object keys",
              );
            }
            this.unicodeAccum = 0;
            this.stringSubState = "u1";
            continue;
          }

          if (this.pendingHighSurrogate !== null) {
            await this.flushPendingHighSurrogate();
          }

          let decoded: string;
          switch (esc) {
            case 0x22:
              decoded = '"';
              break;
            case 0x5c:
              decoded = "\\";
              break;
            case 0x2f:
              decoded = "/";
              break;
            case 0x62:
              decoded = "\b";
              break;
            case 0x66:
              decoded = "\f";
              break;
            case 0x6e:
              decoded = "\n";
              break;
            case 0x72:
              decoded = "\r";
              break;
            case 0x74:
              decoded = "\t";
              break;
            default:
              this.fail("invalid_json", `Invalid JSON escape sequence "\\${String.fromCharCode(esc)}"`);
          }
          await this.emitDecodedStringSegment(decoded);
          this.stringSubState = "normal";
          continue;
        }

        // u1..u4 hex digits
        const digit = hexDigitValue(str.charCodeAt(i));
        i += 1;
        if (digit < 0) {
          this.fail("invalid_json", "Invalid hex digit in \\uXXXX escape sequence");
        }
        this.unicodeAccum = (this.unicodeAccum << 4) | digit;
        if (this.stringSubState === "u1") {
          this.stringSubState = "u2";
        } else if (this.stringSubState === "u2") {
          this.stringSubState = "u3";
        } else if (this.stringSubState === "u3") {
          this.stringSubState = "u4";
        } else {
          const codeUnit = this.unicodeAccum;
          this.stringSubState = "normal";
          if (this.pendingHighSurrogate !== null) {
            if (codeUnit >= 0xdc00 && codeUnit <= 0xdfff) {
              const cp =
                0x10000 +
                ((this.pendingHighSurrogate - 0xd800) << 10) +
                (codeUnit - 0xdc00);
              this.pendingHighSurrogate = null;
              await this.emitDecodedStringSegment(String.fromCodePoint(cp));
              continue;
            }
            await this.flushPendingHighSurrogate();
          }
          if (codeUnit >= 0xd800 && codeUnit <= 0xdbff) {
            this.pendingHighSurrogate = codeUnit;
          } else {
            await this.emitDecodedStringSegment(String.fromCharCode(codeUnit));
          }
        }
        continue;
      }

      // ======================== NUMBER STATE ========================
      if (this.lexerState === "NUMBER") {
        const c = str.charCodeAt(i);
        const isDigit = c >= 0x30 && c <= 0x39;
        let consumed = false;

        switch (this.numSubState) {
          case "minus":
            if (c === 0x30) {
              this.numSubState = "zero";
              consumed = true;
            } else if (c >= 0x31 && c <= 0x39) {
              this.numSubState = "int";
              consumed = true;
            } else {
              this.fail("invalid_json", "Invalid JSON number after '-'");
            }
            break;
          case "zero":
            if (c === 0x2e) {
              this.numSubState = "dot";
              consumed = true;
            } else if (c === 0x65 || c === 0x45) {
              this.numSubState = "exp_sign";
              consumed = true;
            } else if (isDigit) {
              this.fail("invalid_json", "Leading zeros are forbidden in RFC 8259 JSON numbers");
            }
            break;
          case "int":
            if (isDigit) {
              consumed = true;
            } else if (c === 0x2e) {
              this.numSubState = "dot";
              consumed = true;
            } else if (c === 0x65 || c === 0x45) {
              this.numSubState = "exp_sign";
              consumed = true;
            }
            break;
          case "dot":
            if (isDigit) {
              this.numSubState = "frac";
              consumed = true;
            } else {
              this.fail("invalid_json", "Expected digit after decimal point in JSON number");
            }
            break;
          case "frac":
            if (isDigit) {
              consumed = true;
            } else if (c === 0x65 || c === 0x45) {
              this.numSubState = "exp_sign";
              consumed = true;
            }
            break;
          case "exp_sign":
            if (c === 0x2b || c === 0x2d) {
              this.numSubState = "exp_first";
              consumed = true;
            } else if (isDigit) {
              this.numSubState = "exp";
              consumed = true;
            } else {
              this.fail("invalid_json", "Expected exponent digit in JSON number");
            }
            break;
          case "exp_first":
            if (isDigit) {
              this.numSubState = "exp";
              consumed = true;
            } else {
              this.fail("invalid_json", "Expected exponent digit after sign in JSON number");
            }
            break;
          case "exp":
            if (isDigit) {
              consumed = true;
            }
            break;
        }

        if (consumed) {
          if (this.numBuf.length >= MAX_NUMBER_TOKEN_LENGTH) {
            this.fail("invalid_json", "JSON number literal exceeds max length");
          }
          this.numBuf += str.charAt(i);
          i += 1;
          continue;
        }

        // Delimiter reached; finalize number WITHOUT advancing `i` so IDLE processes delimiter.
        await this.finalizeNumberToken();
        continue;
      }

      // ======================== LITERAL STATE (true / false / null) ========================
      if (this.lexerState === "LITERAL") {
        const expected = this.litTarget.charCodeAt(this.litIndex);
        if (str.charCodeAt(i) !== expected) {
          this.fail("invalid_json", "Invalid JSON literal token");
        }
        i += 1;
        this.litIndex += 1;
        if (this.litIndex === this.litTarget.length) {
          await this.finalizeLiteralToken();
        }
        continue;
      }

      // ======================== IDLE STATE ========================
      while (i < len && isRfc8259Whitespace(str.charCodeAt(i))) {
        i += 1;
      }
      if (i >= len) {
        break;
      }

      const c = str.charCodeAt(i);
      const top = this.stack[this.stack.length - 1];

      // Root MUST be a JSON object `{`
      if (!top) {
        if (c !== 0x7b) {
          this.fail("root_must_be_object", "Request JSON root value must be an object");
        }
        i += 1;
        this.stack.push({
          container: "object",
          schema: this.rootSchema(),
          suppressOutput: false,
          emittedCount: 0,
          seenKeys: new Set(),
          objectState: "key_or_end",
          currentKey: null,
          currentCanonicalKey: null,
          currentChildSuppress: false,
          currentChildSchema: "freeform_value",
          currentChildCapture: "none",
        });
        await this.emitAscii("{");
        continue;
      }

      if (top.container === "object") {
        if (top.objectState === "key_or_end") {
          if (c === 0x7d && top.seenKeys.size === 0) {
            i += 1;
            await this.validateAndFinalizeClosedObject(top);
            if (!top.suppressOutput) {
              await this.emitAscii("}");
            }
            this.stack.pop();
            this.markValueComplete();
            continue;
          }
          if (c !== 0x22) {
            this.fail("invalid_json", "Expected string key or '}' in JSON object");
          }
          i += 1;
          this.lexerState = "STRING";
          this.stringMode = "key";
          this.stringSubState = "normal";
          this.pendingHighSurrogate = null;
          this.keyBuf = "";
          continue;
        }

        if (top.objectState === "colon") {
          if (c !== 0x3a) {
            this.fail("invalid_json", "Expected ':' after JSON object key");
          }
          i += 1;
          top.objectState = "value";
          continue;
        }

        if (top.objectState === "comma_or_end") {
          if (c === 0x2c) {
            i += 1;
            top.objectState = "key_or_end";
            continue;
          }
          if (c === 0x7d) {
            i += 1;
            await this.validateAndFinalizeClosedObject(top);
            if (!top.suppressOutput) {
              await this.emitAscii("}");
            }
            this.stack.pop();
            this.markValueComplete();
            continue;
          }
          this.fail("invalid_json", "Expected ',' or '}' in JSON object");
        }
      } else {
        if (top.arrayState === "value_or_end" && c === 0x5d && top.itemCount === 0) {
          i += 1;
          this.validateClosedArray(top);
          if (!top.suppressOutput) {
            await this.emitAscii("]");
          }
          this.stack.pop();
          this.markValueComplete();
          continue;
        }
        if (top.arrayState === "comma_or_end") {
          if (c === 0x2c) {
            i += 1;
            top.arrayState = "value_or_end";
            continue;
          }
          if (c === 0x5d) {
            i += 1;
            this.validateClosedArray(top);
            if (!top.suppressOutput) {
              await this.emitAscii("]");
            }
            this.stack.pop();
            this.markValueComplete();
            continue;
          }
          this.fail("invalid_json", "Expected ',' or ']' in JSON array");
        }
      }

      // Value position
      const ctx = this.currentValueContext();

      if (c === 0x7b) {
        if (this.stack.length >= MAX_JSON_NESTING_DEPTH) {
          this.fail(
            "max_depth_exceeded",
            `JSON nesting depth exceeds maximum allowed depth of ${MAX_JSON_NESTING_DEPTH}`,
          );
        }
        this.assertSchemaAllowsObject(ctx.schema);
        await this.prepareValueStart();
        i += 1;
        const parentIsSystem =
          (ctx.parent?.container === "object" && Boolean(ctx.parent.isSystemMessage)) ||
          (ctx.parent?.container === "array" && ctx.parent.isSystemContext);
        this.stack.push({
          container: "object",
          schema: ctx.schema,
          suppressOutput: ctx.suppress,
          emittedCount: 0,
          seenKeys: new Set(),
          objectState: "key_or_end",
          currentKey: null,
          currentCanonicalKey: null,
          currentChildSuppress: false,
          currentChildSchema: "freeform_value",
          currentChildCapture: "none",
          isSystemMessage: parentIsSystem,
        });
        if (!ctx.suppress) {
          await this.emitAscii("{");
        }
        continue;
      }

      if (c === 0x5b) {
        if (this.stack.length >= MAX_JSON_NESTING_DEPTH) {
          this.fail(
            "max_depth_exceeded",
            `JSON nesting depth exceeds maximum allowed depth of ${MAX_JSON_NESTING_DEPTH}`,
          );
        }
        const elemInfo = this.resolveArrayElementSchema(ctx.schema, ctx.parent);
        await this.prepareValueStart();
        i += 1;
        this.stack.push({
          container: "array",
          schema: ctx.schema,
          suppressOutput: ctx.suppress,
          emittedCount: 0,
          arrayState: "value_or_end",
          elementSchema: elemInfo.elementSchema,
          elementCapture: elemInfo.elementCapture,
          itemCount: 0,
          isSystemContext: elemInfo.isSystemContext,
        });
        if (!ctx.suppress) {
          await this.emitAscii("[");
        }
        continue;
      }

      if (c === 0x22) {
        this.assertSchemaAllowsString(ctx.schema);
        await this.prepareValueStart();
        i += 1;
        this.lexerState = "STRING";
        this.stringMode = "value";
        this.stringSubState = "normal";
        this.pendingHighSurrogate = null;
        this.activeValueSchema = ctx.schema;
        this.activeValueSuppress = ctx.suppress;
        this.activeStringCapture = ctx.capture;
        this.activeStringBuf = "";
        this.activeStringCharLen = 0;
        this.activeStringKey = ctx.key;
        this.activeStringParent = ctx.parent;
        if (!ctx.suppress) {
          await this.emitAscii('"');
        }
        continue;
      }

      if (c === 0x2d || (c >= 0x30 && c <= 0x39)) {
        this.assertSchemaAllowsNumber(ctx.schema);
        await this.prepareValueStart();
        i += 1;
        this.lexerState = "NUMBER";
        this.numBuf = String.fromCharCode(c);
        this.numSubState = c === 0x2d ? "minus" : c === 0x30 ? "zero" : "int";
        this.activeNumSchema = ctx.schema;
        this.activeNumSuppress = ctx.suppress;
        this.activeNumKey = ctx.key;
        this.activeNumParent = ctx.parent;
        continue;
      }

      if (c === 0x74 || c === 0x66 || c === 0x6e) {
        const target = c === 0x74 ? "true" : c === 0x66 ? "false" : "null";
        if (target === "null") {
          this.assertSchemaAllowsNull(ctx.schema);
        } else {
          this.assertSchemaAllowsBoolean(ctx.schema);
        }
        await this.prepareValueStart();
        i += 1;
        this.lexerState = "LITERAL";
        this.litTarget = target;
        this.litIndex = 1;
        this.activeLitSchema = ctx.schema;
        this.activeLitSuppress = ctx.suppress;
        this.activeLitKey = ctx.key;
        this.activeLitParent = ctx.parent;
        continue;
      }

      this.fail("invalid_json", `Unexpected token "${String.fromCharCode(c)}" in JSON stream`);
    }
  }

  public async feedBytes(chunk: Uint8Array): Promise<void> {
    for (let offset = 0; offset < chunk.byteLength; offset += MAX_DECODE_SLICE_BYTES) {
      const sub = chunk.subarray(
        offset,
        Math.min(offset + MAX_DECODE_SLICE_BYTES, chunk.byteLength),
      );
      let decoded: string;
      try {
        decoded = this.utf8Decoder.decode(sub, { stream: true });
      } catch {
        this.fail("invalid_utf8", "Request body contains invalid UTF-8 byte sequences");
      }
      if (decoded.length > 0) {
        await this.processDecodedChunk(decoded);
      }
    }
  }

  public async finish(): Promise<{
    readonly metadata: CanonicalizedControlMetadata;
    readonly route: ResolvedRoute;
    readonly outputBytes: number;
  }> {
    let tail: string;
    try {
      tail = this.utf8Decoder.decode(new Uint8Array(0), { stream: false });
    } catch {
      this.fail("invalid_utf8", "Request body ended with truncated UTF-8 sequence");
    }
    if (tail.length > 0) {
      await this.processDecodedChunk(tail);
    }

    if (this.lexerState === "NUMBER") {
      await this.finalizeNumberToken();
    }

    if (this.lexerState !== "DONE" || this.stack.length !== 0) {
      this.fail("unexpected_eof", "Unexpected end of JSON input");
    }

    await this.flushOutput();

    if (!this.resolvedRoute || !this.rawModel) {
      this.fail("missing_required_field", 'Missing required field "model"');
    }

    const systemPromptHash = this.systemHasher
      ? this.systemHasher.digestHex()
      : undefined;

    const effectiveMaxOutputTokens =
      this.maxOutputTokens ?? this.maxCompletionTokens ?? this.maxTokens;

    return {
      metadata: {
        wireEndpoint: this.wireEndpoint,
        providerSlug: this.resolvedRoute.providerSlug,
        canonicalModelSlug: this.resolvedRoute.canonicalModelSlug,
        upstreamModelId: this.resolvedRoute.upstreamModelId,
        modelFamily: this.resolvedRoute.modelFamily,
        marketId: this.resolvedRoute.marketId,
        profileId: this.resolvedRoute.profile.profile_id,
        routeSource: this.resolvedRoute.routeSource,
        rawModel: this.rawModel,
        stream: this.streamFlag,
        ...(effectiveMaxOutputTokens !== undefined
          ? { maxOutputTokens: effectiveMaxOutputTokens }
          : {}),
        textBytes: this.textBytes,
        mediaBase64Bytes: this.mediaBase64Bytes,
        ...(systemPromptHash ? { systemPromptHash } : {}),
        upstreamMaxBodyBytes: this.resolvedRoute.profile.upstream_max_body_bytes,
      },
      route: this.resolvedRoute,
      outputBytes: this.totalOutputBytes,
    };
  }
}

/**
 * Streams a raw (or gzip-compressed) request body through bounded decompression,
 * strict RFC 8259 anti-smuggling canonicalization, O(1) `model:provider` -> `upstream_model_id`
 * rewrite, and exact triplet `PolicyProfile(wire_endpoint, provider, model_family)`
 * intersection validation into `options.sink`.
 *
 * Peak memory is O(nesting_depth <= 64) regardless of body size (supports 100+ MB
 * payloads including payloads with a trailing `"model"` field).
 */
export async function canonicalizeRequestStream(
  inputStream: ReadableStream<Uint8Array>,
  options: CanonicalizeStreamOptions,
): Promise<CanonicalizeStreamResult> {
  const zoneMaxBytes = options.zoneMaxBytes ?? DEFAULT_ZONE_MAX_BODY_BYTES;
  const canonicalizer = new StreamingCanonicalizer(options);

  let streamToRead = inputStream;
  let compressedBytes = 0;

  if (options.contentEncoding === "gzip") {
    const compressedLimiter = new TransformStream<Uint8Array, Uint8Array<ArrayBuffer>>({
      transform(chunk, controller) {
        compressedBytes += chunk.byteLength;
        if (compressedBytes > zoneMaxBytes) {
          controller.error(
            make413Error(
              compressedBytes,
              zoneMaxBytes,
              canonicalizer.getUpstreamMaxBytes(),
              "Compressed request body exceeds limit",
              canonicalizer.getResolvedProvider(),
            ),
          );
          return;
        }
        const safeChunk: Uint8Array<ArrayBuffer> =
          chunk.buffer instanceof ArrayBuffer
            ? (chunk as Uint8Array<ArrayBuffer>)
            : new Uint8Array(chunk);
        controller.enqueue(safeChunk);
      },
    });
    const gunzip = new DecompressionStream("gzip");
    streamToRead = inputStream.pipeThrough(compressedLimiter).pipeThrough(gunzip);
  }

  const reader = streamToRead.getReader();
  let decompressedInputBytes = 0;

  try {
    while (true) {
      if (options.signal?.aborted) {
        throw new PortokHttpError({
          status: 499,
          code: "client_aborted",
          message: "Client disconnected during request body streaming",
          provider: canonicalizer.getResolvedProvider(),
        });
      }

      let readResult: ReadableStreamReadResult<Uint8Array>;
      try {
        readResult = await reader.read();
      } catch (err) {
        if (err instanceof PortokHttpError) {
          throw err;
        }
        if (options.contentEncoding === "gzip") {
          throw new PortokHttpError({
            status: 400,
            code: "invalid_gzip_stream",
            message: "Invalid or corrupted gzip request body",
            provider: canonicalizer.getResolvedProvider(),
          });
        }
        throw err;
      }

      if (readResult.done) {
        break;
      }

      const chunk = readResult.value;
      decompressedInputBytes += chunk.byteLength;
      canonicalizer.recordDecompressedInputBytes(decompressedInputBytes);

      if (decompressedInputBytes > canonicalizer.getEffectiveMaxBytes()) {
        await reader.cancel("body_limit_exceeded").catch(() => undefined);
        throw make413Error(
          decompressedInputBytes,
          zoneMaxBytes,
          canonicalizer.getUpstreamMaxBytes(),
          options.contentEncoding === "gzip"
            ? "Decompressed request body exceeds size limit (compression bomb rejected)"
            : "Request body exceeds size limit",
          canonicalizer.getResolvedProvider(),
        );
      }

      await canonicalizer.feedBytes(chunk);
    }

    const finished = await canonicalizer.finish();
    return {
      metadata: finished.metadata,
      route: finished.route,
      inputBytes: decompressedInputBytes,
      outputBytes: finished.outputBytes,
    };
  } catch (err) {
    await reader.cancel("canonicalize_error").catch(() => undefined);
    throw err;
  } finally {
    reader.releaseLock();
  }
}

export interface CanonicalizeBytesResult extends CanonicalizeStreamResult {
  readonly outputJson: string;
  readonly outputBytesBuffer: Uint8Array;
}

/**
 * Convenience helper for small requests and unit/fuzz tests: runs the EXACT same
 * `canonicalizeRequestStream` code path over a `string` or `Uint8Array` (optionally
 * split into custom chunk sizes to verify cross-chunk UTF-8 / token boundary safety).
 */
export async function canonicalizeRequestBytes(
  input: string | Uint8Array,
  options: Omit<CanonicalizeStreamOptions, "sink"> & {
    readonly chunkSize?: number;
    readonly onModelObserved?: CanonicalOutputSink["onModelObserved"];
  },
): Promise<CanonicalizeBytesResult> {
  const rawBytes = typeof input === "string" ? textEncoder.encode(input) : input;
  const chunkSize = options.chunkSize && options.chunkSize > 0 ? options.chunkSize : 16_384;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      if (rawBytes.byteLength === 0) {
        controller.close();
        return;
      }
      for (let offset = 0; offset < rawBytes.byteLength; offset += chunkSize) {
        controller.enqueue(
          rawBytes.subarray(offset, Math.min(offset + chunkSize, rawBytes.byteLength)),
        );
      }
      controller.close();
    },
  });

  const chunks: Uint8Array[] = [];
  const sink: CanonicalOutputSink = {
    async write(chunk) {
      chunks.push(chunk);
    },
    ...(options.onModelObserved ? { onModelObserved: options.onModelObserved } : {}),
  };

  const result = await canonicalizeRequestStream(stream, {
    ...options,
    sink,
  });

  const totalLen = chunks.reduce((acc, c) => acc + c.byteLength, 0);
  const merged = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    merged.set(c, pos);
    pos += c.byteLength;
  }

  return {
    ...result,
    outputBytesBuffer: merged,
    outputJson: new TextDecoder("utf-8").decode(merged),
  };
}
