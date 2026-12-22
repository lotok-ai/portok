import {
  PortokHttpError,
  type PolicyProfile,
  type SanitizedHeaders,
  type WireEndpoint,
} from "./types.js";

/** Default Alpha Cloudflare Free/Pro Zone body limit: 100 MiB. */
export const DEFAULT_ZONE_MAX_BODY_BYTES = 104_857_600;

/**
 * Maximum upstream body ceiling across any Alpha provider on each wire dialect
 * (tightened immediately upon observing `model` and re-verified at root closure
 * against the exact triplet `PolicyProfile.upstream_max_body_bytes`).
 */
export const WIRE_ENDPOINT_MAX_UPSTREAM_BODY_BYTES: Readonly<
  Record<WireEndpoint, number>
> = {
  "openai-chat": 52_428_800,
  "openai-responses": 52_428_800,
  "anthropic-messages": 134_217_728,
};

/**
 * Audited stateless `anthropic-beta` union allowlist (ADR-1 §3.3).
 *
 * Explicitly excludes stateful/server-tool/variable-price betas such as:
 * `files-api-*`, `mcp-client-*`, `code-execution-*`, `computer-use-*`,
 * `context-1m-*` (2x pricing), `extended-cache-ttl-*` (1h 2x pricing).
 */
export const ANTHROPIC_BETA_UNION_ALLOWLIST: ReadonlySet<string> = new Set([
  "prompt-caching-2024-07-31",
  "interleaved-thinking-2025-05-14",
  "output-128k-2025-02-19",
  "token-efficient-tools-2025-02-19",
]);

/**
 * HTTP headers permitted by gateway header allowlist (excluding auth headers which
 * are extracted separately and never passed through raw).
 */
export const ALLOWED_PASSTHROUGH_HEADERS: ReadonlySet<string> = new Set([
  "content-type",
  "anthropic-version",
  "anthropic-beta",
  "x-lotok-route",
]);

/**
 * Validates and sanitizes incoming request headers strictly against ADR-1 header allowlist.
 * Non-allowlisted headers are dropped; invalid allowlisted headers fail closed with 400/415.
 * When a resolved triplet `PolicyProfile` is provided, `anthropic-beta` flags are also
 * intersected against `profile.allowed_anthropic_betas`.
 */
export function sanitizeRequestHeaders(
  headers: Headers,
  wireEndpoint: WireEndpoint,
  profile?: PolicyProfile,
): SanitizedHeaders {
  const rawContentType = headers.get("content-type")?.trim() ?? "";
  const mediaType = rawContentType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (mediaType !== "application/json") {
    throw new PortokHttpError({
      status: 415,
      code: "unsupported_content_type",
      message: `Content-Type must be "application/json" (got "${rawContentType || "missing"}")`,
      provider: profile?.provider_slug,
    });
  }

  const rawEncoding = headers.get("content-encoding")?.trim().toLowerCase() ?? "";
  let contentEncoding: "identity" | "gzip" = "identity";
  if (rawEncoding === "" || rawEncoding === "identity") {
    contentEncoding = "identity";
  } else if (rawEncoding === "gzip") {
    contentEncoding = "gzip";
  } else {
    throw new PortokHttpError({
      status: 415,
      code: "unsupported_content_encoding",
      message: `Content-Encoding "${rawEncoding}" is not supported; use "gzip" or uncompressed JSON`,
      provider: profile?.provider_slug,
    });
  }

  let lotokRoute: string | undefined;
  const rawRoute = headers.get("x-lotok-route")?.trim();
  if (rawRoute !== undefined && rawRoute.length > 0) {
    if (!/^[a-zA-Z0-9._:/-]{1,128}$/.test(rawRoute)) {
      throw new PortokHttpError({
        status: 400,
        code: "invalid_route_header",
        message: "Header x-lotok-route contains invalid characters",
        provider: profile?.provider_slug,
      });
    }
    lotokRoute = rawRoute;
  }

  let anthropicVersion: string | undefined;
  let anthropicBeta: string | undefined;

  if (wireEndpoint === "anthropic-messages") {
    const rawVersion = headers.get("anthropic-version")?.trim();
    if (rawVersion !== undefined && rawVersion.length > 0) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(rawVersion)) {
        throw new PortokHttpError({
          status: 400,
          code: "invalid_anthropic_version",
          message: `Invalid anthropic-version header "${rawVersion}"`,
          provider: profile?.provider_slug,
        });
      }
      anthropicVersion = rawVersion;
    }

    const rawBeta = headers.get("anthropic-beta")?.trim();
    if (rawBeta !== undefined && rawBeta.length > 0) {
      const items = parseAnthropicBetaFlags(rawBeta);
      validateAnthropicBetaFlags(items, profile);
      anthropicBeta = items.join(",");
    }
  } else if (headers.has("anthropic-beta")) {
    throw new PortokHttpError({
      status: 400,
      code: "disallowed_header",
      message: `Header "anthropic-beta" is not allowed on "${wireEndpoint}"`,
      provider: profile?.provider_slug,
    });
  }

  return {
    contentType: "application/json",
    contentEncoding,
    ...(anthropicVersion ? { anthropicVersion } : {}),
    ...(anthropicBeta ? { anthropicBeta } : {}),
    ...(lotokRoute ? { lotokRoute } : {}),
  };
}

export function parseAnthropicBetaFlags(rawHeader: string): string[] {
  const items = rawHeader
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  if (items.length === 0) {
    throw new PortokHttpError({
      status: 400,
      code: "invalid_anthropic_beta",
      message: "Empty anthropic-beta header is not allowed",
    });
  }
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const flag of items) {
    if (!seen.has(flag)) {
      seen.add(flag);
      deduped.push(flag);
    }
  }
  return deduped;
}

export function validateAnthropicBetaFlags(
  flags: readonly string[],
  profile?: PolicyProfile,
): void {
  const allowedSet = profile
    ? new Set(profile.allowed_anthropic_betas)
    : ANTHROPIC_BETA_UNION_ALLOWLIST;
  for (const flag of flags) {
    if (!allowedSet.has(flag)) {
      throw new PortokHttpError({
        status: 400,
        code: "disallowed_anthropic_beta",
        message: profile
          ? `anthropic-beta flag "${flag}" is not allowed by policy profile "${profile.profile_id}"`
          : `anthropic-beta flag "${flag}" is not in the stateless Alpha allowlist`,
        provider: profile?.provider_slug,
      });
    }
  }
}

/**
 * Helper to look up a canonical allowlist key constant from a ReadonlyMap
 * so output JSON keys ALWAYS come from allowlist constants, never raw input bytes.
 */
function buildCanonicalKeyMap(keys: readonly string[]): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  for (const key of keys) {
    map.set(key, key);
  }
  return map;
}

// ============================================================================
// Endpoint 1: OpenAI Chat Completions (`openai-chat`) — Reviewed Safe Union
// Every provider/family-specific key in this union is re-checked against the
// exact triplet PolicyProfile(wire_endpoint, provider, model_family) at root `}`.
// ============================================================================

export const CHAT_ROOT_UNION_KEYS = buildCanonicalKeyMap([
  "model", // suppressed during scan; rewritten to upstream_model_id at root closure
  "messages",
  "max_completion_tokens",
  "max_tokens",
  "temperature",
  "top_p",
  "stop",
  "presence_penalty",
  "frequency_penalty",
  "seed",
  "logprobs",
  "top_logprobs",
  "response_format",
  "reasoning_effort", // gated by triplet PolicyProfile (OpenAI o-series / gpt-5)
  "thinking", // gated by triplet PolicyProfile (DeepSeek / GLM / Kimi toggle)
  "reasoning_split", // gated by triplet PolicyProfile (MiniMax native reasoning toggle)
  "stream",
  "stream_options", // suppressed; gated & conditionally forced by triplet PolicyProfile
  "store", // suppressed; gated & conditionally forced ONLY for OpenAI
  "n", // strictly === 1 or null
  "modalities", // strictly ["text"] only (rejects "audio"); gated by triplet
  "tools",
  "tool_choice",
  "parallel_tool_calls",
]);

export const CHAT_REASONING_EFFORT_UNION_VALUES: ReadonlySet<string> = new Set([
  "none",
  "minimal",
  "low",
  "medium",
  "high",
]);

export const CHAT_THINKING_TOGGLE_KEYS = buildCanonicalKeyMap(["type"]);

export const CHAT_THINKING_TOGGLE_TYPES: ReadonlySet<string> = new Set([
  "enabled",
  "disabled",
]);

export const CHAT_MESSAGE_KEYS = buildCanonicalKeyMap([
  "role",
  "content",
  "name",
  "tool_calls",
  "tool_call_id",
  "refusal",
  "reasoning_content", // gated by triplet allow_message_reasoning_content (DeepSeek/GLM/Kimi/MiniMax)
]);

export const CHAT_MESSAGE_ROLES: ReadonlySet<string> = new Set([
  "system",
  "developer",
  "user",
  "assistant",
  "tool",
]);

export const CHAT_CONTENT_BLOCK_KEYS = buildCanonicalKeyMap([
  "type",
  "text",
  "image_url",
]);

export const CHAT_IMAGE_URL_KEYS = buildCanonicalKeyMap(["url", "detail"]);

export const IMAGE_DETAIL_VALUES: ReadonlySet<string> = new Set([
  "auto",
  "low",
  "high",
]);

export const CHAT_TOOL_CALL_KEYS = buildCanonicalKeyMap([
  "id",
  "type",
  "function",
]);

export const CHAT_TOOL_CALL_FUNCTION_KEYS = buildCanonicalKeyMap([
  "name",
  "arguments",
]);

export const CHAT_TOOL_KEYS = buildCanonicalKeyMap(["type", "function"]);

export const CHAT_TOOL_FUNCTION_KEYS = buildCanonicalKeyMap([
  "name",
  "description",
  "parameters",
  "strict",
]);

export const CHAT_TOOL_CHOICE_STRINGS: ReadonlySet<string> = new Set([
  "none",
  "auto",
  "required",
]);

export const CHAT_TOOL_CHOICE_OBJECT_KEYS = buildCanonicalKeyMap([
  "type",
  "function",
]);

export const CHAT_TOOL_CHOICE_FUNCTION_KEYS = buildCanonicalKeyMap(["name"]);

export const CHAT_RESPONSE_FORMAT_KEYS = buildCanonicalKeyMap([
  "type",
  "json_schema",
]);

export const CHAT_JSON_SCHEMA_KEYS = buildCanonicalKeyMap([
  "name",
  "description",
  "schema",
  "strict",
]);

export const CHAT_STREAM_OPTIONS_KEYS = buildCanonicalKeyMap(["include_usage"]);

// ============================================================================
// Endpoint 2: OpenAI Responses (`openai-responses`) — Reviewed Safe Union
// ============================================================================

export const RESPONSES_ROOT_UNION_KEYS = buildCanonicalKeyMap([
  "model", // suppressed during scan; rewritten to upstream_model_id at root closure
  "input",
  "instructions",
  "max_output_tokens",
  "temperature",
  "top_p",
  "text",
  "reasoning", // gated by triplet PolicyProfile (o-series / gpt-5)
  "stream",
  "stream_options", // ONLY `include_obfuscation`; `include_usage` REJECTED!
  "store", // suppressed; forced to false ONLY when triplet forced_overrides.store === false
  "tools",
  "tool_choice",
  "parallel_tool_calls",
  "truncation",
]);

export const RESPONSES_STREAM_OPTIONS_KEYS = buildCanonicalKeyMap([
  "include_obfuscation",
]);

export const RESPONSES_TEXT_KEYS = buildCanonicalKeyMap([
  "format",
  "verbosity",
]);

export const RESPONSES_TEXT_FORMAT_KEYS = buildCanonicalKeyMap([
  "type",
  "name",
  "description",
  "schema",
  "strict",
]);

export const RESPONSES_VERBOSITY_VALUES: ReadonlySet<string> = new Set([
  "low",
  "medium",
  "high",
]);

export const RESPONSES_REASONING_KEYS = buildCanonicalKeyMap([
  "effort",
  "summary",
]);

export const RESPONSES_REASONING_SUMMARY_VALUES: ReadonlySet<string> = new Set([
  "auto",
  "concise",
  "detailed",
]);

export const RESPONSES_TRUNCATION_VALUES: ReadonlySet<string> = new Set([
  "auto",
  "disabled",
]);

export const RESPONSES_TOOL_KEYS = buildCanonicalKeyMap([
  "type",
  "name",
  "description",
  "parameters",
  "strict",
]);

export const RESPONSES_TOOL_CHOICE_OBJECT_KEYS = buildCanonicalKeyMap([
  "type",
  "name",
]);

export const RESPONSES_INPUT_ITEM_KEYS = buildCanonicalKeyMap([
  "type",
  "role",
  "content",
  "id",
  "status",
  // function_call / function_call_output
  "call_id",
  "name",
  "arguments",
  "output",
  // reasoning item passthrough (verbatim untouched!)
  "summary",
  "encrypted_content",
]);

export const RESPONSES_INPUT_ITEM_TYPES: ReadonlySet<string> = new Set([
  "message",
  "function_call",
  "function_call_output",
  "reasoning",
]);

export const RESPONSES_MESSAGE_ROLES: ReadonlySet<string> = new Set([
  "system",
  "developer",
  "user",
  "assistant",
]);

export const RESPONSES_CONTENT_PART_KEYS = buildCanonicalKeyMap([
  "type",
  "text",
  "refusal",
  "image_url",
  "detail",
  "annotations",
]);

export const RESPONSES_CONTENT_PART_TYPES: ReadonlySet<string> = new Set([
  "input_text",
  "output_text",
  "text",
  "refusal",
  "input_image",
  "reasoning_text",
]);

export const RESPONSES_REASONING_SUMMARY_KEYS = buildCanonicalKeyMap([
  "type",
  "text",
]);

// ============================================================================
// Endpoint 3: Anthropic Messages (`anthropic-messages`) — Reviewed Safe Union
// ============================================================================

export const ANTHROPIC_ROOT_UNION_KEYS = buildCanonicalKeyMap([
  "model", // suppressed during scan; rewritten to upstream_model_id at root closure
  "messages",
  "system",
  "max_tokens",
  "temperature",
  "top_p",
  "top_k",
  "stop_sequences",
  "stream",
  "thinking", // gated by triplet PolicyProfile (disallowed on claude-3.5-haiku, deepseek-v3, kimi-k2)
  "tools",
  "tool_choice",
]);

export const ANTHROPIC_THINKING_CONFIG_KEYS = buildCanonicalKeyMap([
  "type",
  "budget_tokens",
]);

export const ANTHROPIC_THINKING_CONFIG_TYPES: ReadonlySet<string> = new Set([
  "enabled",
  "disabled",
  "adaptive",
]);

export const ANTHROPIC_CACHE_CONTROL_KEYS = buildCanonicalKeyMap([
  "type",
  "ttl",
]);

export const ANTHROPIC_SYSTEM_BLOCK_KEYS = buildCanonicalKeyMap([
  "type",
  "text",
  "cache_control",
]);

export const ANTHROPIC_MESSAGE_KEYS = buildCanonicalKeyMap([
  "role",
  "content",
]);

export const ANTHROPIC_MESSAGE_ROLES: ReadonlySet<string> = new Set([
  "user",
  "assistant",
]);

export const ANTHROPIC_CONTENT_BLOCK_KEYS = buildCanonicalKeyMap([
  "type",
  "text",
  "source",
  "id",
  "name",
  "input",
  "tool_use_id",
  "content",
  "is_error",
  "thinking",
  "signature",
  "data",
  "cache_control",
]);

export const ANTHROPIC_CONTENT_BLOCK_TYPES: ReadonlySet<string> = new Set([
  "text",
  "image",
  "tool_use",
  "tool_result",
  "thinking",
  "redacted_thinking",
]);

export const ANTHROPIC_TOOL_RESULT_BLOCK_KEYS = buildCanonicalKeyMap([
  "type",
  "text",
  "source",
  "cache_control",
]);

export const ANTHROPIC_IMAGE_SOURCE_KEYS = buildCanonicalKeyMap([
  "type",
  "media_type",
  "data",
]);

export const ANTHROPIC_IMAGE_MEDIA_TYPES: ReadonlySet<string> = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
]);

export const ANTHROPIC_TOOL_KEYS = buildCanonicalKeyMap([
  "type",
  "name",
  "description",
  "input_schema",
  "cache_control",
]);

export const ANTHROPIC_TOOL_CHOICE_KEYS = buildCanonicalKeyMap([
  "type",
  "name",
  "disable_parallel_tool_use",
]);

export const ANTHROPIC_TOOL_CHOICE_TYPES: ReadonlySet<string> = new Set([
  "auto",
  "any",
  "tool",
  "none",
]);

/**
 * Validates that an inline OpenAI `image_url.url` prefix is a Base64 image data URL
 * (`data:image/<subtype>;base64,...`). Evaluated on the first <= 64 chars while streaming
 * so multi-megabyte Base64 images are NEVER buffered in RAM.
 */
export function isValidBase64ImageDataUrlPrefix(prefix: string): boolean {
  return /^data:image\/[a-zA-Z0-9.+-]{1,32};base64,/.test(prefix);
}

/**
 * Returns the reviewed safe union root key map for a wire endpoint.
 */
export function getWireEndpointUnionRootKeys(
  wireEndpoint: WireEndpoint,
): ReadonlyMap<string, string> {
  switch (wireEndpoint) {
    case "openai-chat":
      return CHAT_ROOT_UNION_KEYS;
    case "openai-responses":
      return RESPONSES_ROOT_UNION_KEYS;
    case "anthropic-messages":
      return ANTHROPIC_ROOT_UNION_KEYS;
  }
}
