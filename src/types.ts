/**
 * Core Web-Standard TypeScript contracts for `@lotok-ai/portok`.
 * Zero third-party runtime dependencies; compatible with Cloudflare Workers,
 * Node.js LTS, Bun, and Deno.
 */

export const WIRE_ENDPOINTS = [
  "openai-chat",
  "openai-responses",
  "anthropic-messages",
] as const;

export type WireEndpoint = (typeof WIRE_ENDPOINTS)[number];

export const ALPHA_PROVIDERS = [
  "anthropic",
  "deepseek",
  "glm",
  "kimi",
  "minimax",
  "openai",
] as const;

export type AlphaProviderSlug = (typeof ALPHA_PROVIDERS)[number];

export type RegionMetadata = "unknown" | readonly string[];

export interface PolicyForcedOverrides {
  /**
   * When explicitly `false`, buyer-supplied `store` is stripped and `"store":false`
   * is emitted at root closure. MUST ONLY be configured for providers that recognize
   * OpenAI's `store` field (`openai`). MUST be omitted for DeepSeek, GLM, Kimi,
   * MiniMax, and Anthropic.
   */
  readonly store?: false;
  /**
   * When `true`, buyer-supplied `stream_options` is stripped and
   * `"stream_options":{"include_usage":true}` is emitted ONLY when `stream === true`.
   * MUST ALWAYS be `false` on `openai-responses` and `anthropic-messages`.
   */
  readonly stream_options_include_usage_when_streaming: boolean;
}

export type ThinkingMode = "none" | "anthropic" | "toggle";

/**
 * Triplet PolicyProfile keyed by `(wire_endpoint, provider_slug, model_family)`.
 * Enforces strict Unknown-Field-Deny allowlists and conditional forcedOverrides.
 */
export interface PolicyProfile {
  readonly profile_id: string;
  readonly wire_endpoint: WireEndpoint;
  readonly provider_slug: AlphaProviderSlug;
  readonly model_family: string;
  readonly allowed_root_keys: readonly string[];
  readonly required_root_keys: readonly string[];
  readonly allowed_headers: readonly string[];
  readonly allowed_anthropic_betas: readonly string[];
  readonly allowed_reasoning_effort?: readonly string[];
  readonly thinking_mode: ThinkingMode;
  readonly allow_reasoning_split: boolean;
  readonly allow_message_reasoning_content: boolean;
  readonly allow_cache_control_5m: boolean;
  readonly accept_store_field: boolean;
  readonly accept_stream_options: boolean;
  readonly forced_overrides: PolicyForcedOverrides;
  readonly upstream_max_body_bytes: number;
}

export interface PortokModelEntry {
  readonly canonical_model_slug: string;
  readonly provider_slug: AlphaProviderSlug;
  readonly upstream_model_id: string;
  readonly model_family: string;
  readonly wire_endpoints: readonly WireEndpoint[];
  readonly policy_profile_ids: Readonly<Partial<Record<WireEndpoint, string>>>;
  readonly upstream_origins: readonly string[];
  readonly upstream_region: RegionMetadata;
  readonly data_residency: RegionMetadata;
}

export interface PortokRegistryBundle {
  readonly schema_version: "1.0.0";
  readonly bundle_id: string;
  readonly engine_version: string;
  readonly effective_from_iso: string;
  readonly models: readonly PortokModelEntry[];
  readonly policy_profiles: Readonly<Record<string, PolicyProfile>>;
}

export interface PortokLatestPointer {
  readonly schema_version: "1.0.0";
  readonly bundle_id: string;
  readonly snapshot_path: string;
  readonly sha256: string;
  readonly effective_from_iso: string;
}

export interface PortokHttpErrorInit {
  readonly status: number;
  readonly code: string;
  readonly message: string;
  readonly provider?: AlphaProviderSlug;
  readonly source?: "zone_limit" | "upstream_limit";
}

export class PortokHttpError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly provider?: AlphaProviderSlug;
  public readonly source?: "zone_limit" | "upstream_limit";

  public constructor(init: PortokHttpErrorInit) {
    super(init.message);
    this.name = "PortokHttpError";
    this.status = init.status;
    this.code = init.code;
    this.provider = init.provider;
    this.source = init.source;
  }
}

export interface SanitizedHeaders {
  readonly contentType: "application/json";
  readonly contentEncoding: "identity" | "gzip";
  readonly anthropicVersion?: string;
  readonly anthropicBeta?: string;
  readonly lotokRoute?: string;
}

export type RouteSource =
  | "path"
  | "header"
  | "model_suffix"
  | "default_route"
  | "unique_registry_match";

export interface ResolvedRoute {
  readonly canonicalModelSlug: string;
  readonly providerSlug: AlphaProviderSlug;
  readonly upstreamModelId: string;
  readonly modelFamily: string;
  readonly wireEndpoint: WireEndpoint;
  /** Normalized Alpha primary market contract ID: `<canonical_model_slug>:<provider_slug>:main`. */
  readonly marketId: string;
  readonly routeSource: RouteSource;
  readonly entry: PortokModelEntry;
  readonly profile: PolicyProfile;
}

export interface CanonicalizedControlMetadata {
  readonly wireEndpoint: WireEndpoint;
  readonly providerSlug: AlphaProviderSlug;
  readonly canonicalModelSlug: string;
  readonly upstreamModelId: string;
  readonly modelFamily: string;
  readonly marketId: string;
  readonly profileId: string;
  readonly routeSource: RouteSource;
  readonly rawModel: string;
  readonly stream: boolean;
  readonly maxOutputTokens?: number;
  readonly textBytes: number;
  readonly mediaBase64Bytes: number;
  readonly systemPromptHash?: string;
  readonly upstreamMaxBodyBytes: number;
}

export interface CanonicalOutputSink {
  write(chunk: Uint8Array): Promise<void>;
  /**
   * Optional hook invoked as soon as root `"model"` is decoded in the streaming pass
   * (may be near the beginning or trailing at the end of a 100 MB payload).
   */
  onModelObserved?(rawModel: string, resolved: ResolvedRoute): void;
}

export interface CanonicalizeStreamOptions {
  readonly wireEndpoint: WireEndpoint;
  readonly contentEncoding: "identity" | "gzip";
  readonly zoneMaxBytes?: number;
  /** Optional explicit upstream ceiling override; tightened per triplet PolicyProfile. */
  readonly upstreamMaxBytesOverride?: number;
  /** Highest-precedence route hint from URL path prefix. */
  readonly pathRoute?: string;
  /** Route hint from `X-Lotok-Route` header. */
  readonly routeHeader?: string;
  /** Lowest-precedence route fallback from buyer API Key default route. */
  readonly defaultRoute?: string;
  /** Optional sanitized `anthropic-beta` header flags to validate against resolved triplet profile. */
  readonly anthropicBetaFlags?: readonly string[];
  /** Optional registry bundle override (defaults to bundled Alpha registry). */
  readonly registry?: PortokRegistryBundle;
  readonly sink: CanonicalOutputSink;
  readonly signal?: AbortSignal;
}

export interface CanonicalizeStreamResult {
  readonly metadata: CanonicalizedControlMetadata;
  readonly route: ResolvedRoute;
  readonly inputBytes: number;
  readonly outputBytes: number;
}

export type UpstreamAuthScheme =
  | { readonly kind: "bearer" }
  | { readonly kind: "anthropic_api_key"; readonly defaultAnthropicVersion: string };

export interface UpstreamTransportSpec {
  readonly providerSlug: AlphaProviderSlug;
  /** Hardcoded official HTTPS FQDN allowlist (SSRF protection). */
  readonly officialOrigins: readonly string[];
  readonly defaultOrigin: string;
  readonly dialectPaths: Readonly<Partial<Record<WireEndpoint, string>>>;
  readonly authByDialect: Readonly<Partial<Record<WireEndpoint, UpstreamAuthScheme>>>;
}

export interface UpstreamRequestPlan {
  readonly url: string;
  readonly origin: string;
  readonly path: string;
  readonly method: "POST";
  readonly headers: Headers;
}

export interface ExtractedUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly reasoningTokens: number;
  readonly cacheReadInputTokens: number;
  readonly cacheCreationInputTokens: number;
  readonly totalTokens?: number;
  readonly source: "sse" | "json";
  readonly complete: boolean;
}

export type VendorErrorClass =
  | "hard_credential_error"
  | "safety_block"
  | "rate_limit"
  | "upstream_error";

export interface VendorErrorClassification {
  readonly errorClass: VendorErrorClass;
  readonly providerSlug: AlphaProviderSlug;
  readonly httpStatus: number;
  readonly triggerCircuitBreak: boolean;
  readonly incrementBanBombingCounter: boolean;
  readonly retryable: boolean;
  readonly retryAfterSeconds?: number;
  readonly vendorCode?: string;
  readonly vendorType?: string;
  readonly sanitizedMessage: string;
}
