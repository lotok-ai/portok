import {
  PortokHttpError,
  type AlphaProviderSlug,
  type UpstreamAuthScheme,
  type UpstreamRequestPlan,
  type UpstreamTransportSpec,
  type WireEndpoint,
} from "./types.js";

/**
 * Hardcoded Declarative UpstreamTransportRegistry (ADR-1 · Zero Vendor SDKs · SSRF-proof).
 *
 * Covers all 6 V1.0 Alpha native providers across the 3 standard wire dialects:
 * - `openai`    (`openai-chat`, `openai-responses`)
 * - `anthropic` (`anthropic-messages`)
 * - `deepseek`  (`openai-chat`, `anthropic-messages`)
 * - `glm`       (`openai-chat`, `anthropic-messages`)
 * - `kimi`      (`openai-chat`, `anthropic-messages`)
 * - `minimax`   (`openai-chat`, `anthropic-messages`)
 */
export const UPSTREAM_TRANSPORT_REGISTRY: Readonly<
  Record<AlphaProviderSlug, UpstreamTransportSpec>
> = Object.freeze({
  openai: Object.freeze({
    providerSlug: "openai",
    officialOrigins: Object.freeze(["https://api.openai.com"]),
    defaultOrigin: "https://api.openai.com",
    dialectPaths: Object.freeze({
      "openai-chat": "/v1/chat/completions",
      "openai-responses": "/v1/responses",
    }),
    authByDialect: Object.freeze({
      "openai-chat": Object.freeze({ kind: "bearer" }),
      "openai-responses": Object.freeze({ kind: "bearer" }),
    }),
  }),
  anthropic: Object.freeze({
    providerSlug: "anthropic",
    officialOrigins: Object.freeze(["https://api.anthropic.com"]),
    defaultOrigin: "https://api.anthropic.com",
    dialectPaths: Object.freeze({
      "anthropic-messages": "/v1/messages",
    }),
    authByDialect: Object.freeze({
      "anthropic-messages": Object.freeze({
        kind: "anthropic_api_key",
        defaultAnthropicVersion: "2023-06-01",
      }),
    }),
  }),
  deepseek: Object.freeze({
    providerSlug: "deepseek",
    officialOrigins: Object.freeze(["https://api.deepseek.com"]),
    defaultOrigin: "https://api.deepseek.com",
    dialectPaths: Object.freeze({
      "openai-chat": "/v1/chat/completions",
      "anthropic-messages": "/anthropic/v1/messages",
    }),
    authByDialect: Object.freeze({
      "openai-chat": Object.freeze({ kind: "bearer" }),
      "anthropic-messages": Object.freeze({
        kind: "anthropic_api_key",
        defaultAnthropicVersion: "2023-06-01",
      }),
    }),
  }),
  glm: Object.freeze({
    providerSlug: "glm",
    officialOrigins: Object.freeze([
      "https://api.z.ai",
      "https://open.bigmodel.cn",
    ]),
    defaultOrigin: "https://api.z.ai",
    dialectPaths: Object.freeze({
      "openai-chat": "/api/paas/v4/chat/completions",
      "anthropic-messages": "/api/anthropic/v1/messages",
    }),
    authByDialect: Object.freeze({
      "openai-chat": Object.freeze({ kind: "bearer" }),
      "anthropic-messages": Object.freeze({
        kind: "anthropic_api_key",
        defaultAnthropicVersion: "2023-06-01",
      }),
    }),
  }),
  kimi: Object.freeze({
    providerSlug: "kimi",
    officialOrigins: Object.freeze([
      "https://api.moonshot.ai",
      "https://api.moonshot.cn",
    ]),
    defaultOrigin: "https://api.moonshot.ai",
    dialectPaths: Object.freeze({
      "openai-chat": "/v1/chat/completions",
      "anthropic-messages": "/anthropic/v1/messages",
    }),
    authByDialect: Object.freeze({
      "openai-chat": Object.freeze({ kind: "bearer" }),
      "anthropic-messages": Object.freeze({
        kind: "anthropic_api_key",
        defaultAnthropicVersion: "2023-06-01",
      }),
    }),
  }),
  minimax: Object.freeze({
    providerSlug: "minimax",
    officialOrigins: Object.freeze([
      "https://api.minimax.io",
      "https://api.minimaxi.com",
    ]),
    defaultOrigin: "https://api.minimax.io",
    dialectPaths: Object.freeze({
      "openai-chat": "/v1/chat/completions",
      "anthropic-messages": "/anthropic/v1/messages",
    }),
    authByDialect: Object.freeze({
      "openai-chat": Object.freeze({ kind: "bearer" }),
      "anthropic-messages": Object.freeze({
        kind: "anthropic_api_key",
        defaultAnthropicVersion: "2023-06-01",
      }),
    }),
  }),
});

/**
 * Explicitly stripped sensitive upstream response header names & prefixes
 * (organization IDs, project IDs, upstream request/trace IDs, ratelimit buckets, cookies).
 */
export const SENSITIVE_UPSTREAM_RESPONSE_HEADER_EXACT: ReadonlySet<string> = new Set([
  "openai-organization",
  "openai-project",
  "openai-processing-ms",
  "openai-version",
  "anthropic-organization-id",
  "x-request-id",
  "request-id",
  "x-trace-id",
  "traceparent",
  "tracestate",
  "cf-ray",
  "set-cookie",
  "authorization",
  "x-api-key",
  "server",
  "via",
  "x-powered-by",
  "x-envoy-upstream-service-time",
  "x-cloud-trace-context",
]);

export const SENSITIVE_UPSTREAM_RESPONSE_HEADER_PREFIXES: readonly string[] = [
  "openai-",
  "anthropic-ratelimit-",
  "anthropic-organization-",
  "x-ratelimit-",
  "x-upstream-",
  "x-amzn-",
  "x-goog-",
  "cf-",
];

/**
 * Strict allowlist of upstream response headers forwarded to the buyer.
 * Unknown response headers are dropped by default so newly introduced vendor
 * org-ID or credential-fingerprint headers can never leak.
 */
export const ALLOWED_UPSTREAM_RESPONSE_HEADERS: ReadonlySet<string> = new Set([
  "content-type",
  "cache-control",
  "retry-after",
]);

export function getUpstreamTransportSpec(
  providerSlug: AlphaProviderSlug,
): UpstreamTransportSpec {
  const spec = UPSTREAM_TRANSPORT_REGISTRY[providerSlug];
  if (!spec) {
    throw new PortokHttpError({
      status: 400,
      code: "unknown_provider",
      message: `Unknown provider "${String(providerSlug)}"`,
    });
  }
  return spec;
}

/**
 * Strictly verifies that `origin` is an exact official HTTPS FQDN in the hardcoded
 * `UPSTREAM_TRANSPORT_REGISTRY` for `providerSlug` (prevents SSRF / host confusion).
 */
export function assertAllowedUpstreamOrigin(
  providerSlug: AlphaProviderSlug,
  origin: string,
): string {
  const spec = getUpstreamTransportSpec(providerSlug);
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    throw new PortokHttpError({
      status: 400,
      code: "disallowed_upstream_origin",
      message: `Malformed upstream origin "${origin}" for provider "${providerSlug}"`,
      provider: providerSlug,
    });
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.port !== "" ||
    parsed.pathname !== "/" ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
    throw new PortokHttpError({
      status: 400,
      code: "disallowed_upstream_origin",
      message: `Upstream origin "${origin}" must be a bare official HTTPS FQDN`,
      provider: providerSlug,
    });
  }
  if (!spec.officialOrigins.includes(parsed.origin)) {
    throw new PortokHttpError({
      status: 403,
      code: "disallowed_upstream_origin",
      message: `Origin "${parsed.origin}" is not in the official allowlist for provider "${providerSlug}"`,
      provider: providerSlug,
    });
  }
  return parsed.origin;
}

export interface BuildUpstreamRequestPlanInput {
  readonly providerSlug: AlphaProviderSlug;
  readonly wireEndpoint: WireEndpoint;
  readonly upstreamKey: string;
  readonly preferredOrigin?: string;
  readonly anthropicVersion?: string;
  readonly anthropicBeta?: string;
  readonly contentLength?: number;
}

/**
 * Builds a bare HTTP `fetch()` plan against the hardcoded official FQDN allowlist.
 * Zero vendor JS SDKs; pure Web Standard `Headers`.
 */
export function buildUpstreamRequestPlan(
  input: BuildUpstreamRequestPlanInput,
): UpstreamRequestPlan {
  const spec = getUpstreamTransportSpec(input.providerSlug);
  const path = spec.dialectPaths[input.wireEndpoint];
  const authScheme: UpstreamAuthScheme | undefined =
    spec.authByDialect[input.wireEndpoint];

  if (!path || !authScheme) {
    throw new PortokHttpError({
      status: 400,
      code: "unsupported_wire_endpoint",
      message: `Provider "${input.providerSlug}" does not support wire endpoint "${input.wireEndpoint}"`,
      provider: input.providerSlug,
    });
  }

  if (input.upstreamKey.trim().length === 0) {
    throw new PortokHttpError({
      status: 500,
      code: "missing_upstream_credential",
      message: "Upstream credential must be a non-empty string",
      provider: input.providerSlug,
    });
  }

  const origin = input.preferredOrigin
    ? assertAllowedUpstreamOrigin(input.providerSlug, input.preferredOrigin)
    : spec.defaultOrigin;

  const headers = new Headers();
  headers.set("content-type", "application/json");
  headers.set("accept", "text/event-stream, application/json");

  if (authScheme.kind === "bearer") {
    headers.set("authorization", `Bearer ${input.upstreamKey}`);
  } else {
    headers.set("x-api-key", input.upstreamKey);
    headers.set(
      "anthropic-version",
      input.anthropicVersion && /^\d{4}-\d{2}-\d{2}$/.test(input.anthropicVersion)
        ? input.anthropicVersion
        : authScheme.defaultAnthropicVersion,
    );
    if (input.anthropicBeta && input.anthropicBeta.trim().length > 0) {
      headers.set("anthropic-beta", input.anthropicBeta.trim());
    }
  }

  if (
    input.contentLength !== undefined &&
    Number.isInteger(input.contentLength) &&
    input.contentLength >= 0
  ) {
    headers.set("content-length", String(input.contentLength));
  }

  return {
    url: `${origin}${path}`,
    origin,
    path,
    method: "POST",
    headers,
  };
}

/**
 * Checks whether a response header name is classified as sensitive and must never reach buyers.
 */
export function isSensitiveUpstreamResponseHeader(name: string): boolean {
  const lower = name.toLowerCase();
  if (SENSITIVE_UPSTREAM_RESPONSE_HEADER_EXACT.has(lower)) {
    return true;
  }
  for (const prefix of SENSITIVE_UPSTREAM_RESPONSE_HEADER_PREFIXES) {
    if (lower.startsWith(prefix)) {
      return true;
    }
  }
  return false;
}

/**
 * Sanitizes upstream HTTP response headers via Unknown-Header-Deny allowlist,
 * guaranteeing that supplier org IDs, project IDs, trace IDs, rate-limit buckets,
 * and credentials are never leaked to buyers.
 */
export function sanitizeUpstreamResponseHeaders(
  upstreamHeaders: Headers,
): Headers {
  const out = new Headers();
  upstreamHeaders.forEach((value, rawName) => {
    const name = rawName.toLowerCase();
    if (isSensitiveUpstreamResponseHeader(name)) {
      return;
    }
    if (!ALLOWED_UPSTREAM_RESPONSE_HEADERS.has(name)) {
      return;
    }
    if (name === "retry-after") {
      const trimmed = value.trim();
      if (/^\d{1,6}$/.test(trimmed)) {
        out.set("retry-after", trimmed);
      }
      return;
    }
    out.set(name, value);
  });
  return out;
}

/**
 * Zero-credential redactor for error messages and structured telemetry logs.
 * Strips upstream API keys, buyer platform keys, Bearer headers, and org IDs.
 */
export function redactCredentialStrings(input: string): string {
  return input
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [REDACTED]")
    .replace(/\bsk-ant-[A-Za-z0-9_-]{8,}\b/g, "[REDACTED_KEY]")
    .replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g, "[REDACTED_KEY]")
    .replace(/\bltk_[A-Za-z0-9_-]{8,}\b/g, "[REDACTED_LOTOK_KEY]")
    .replace(/\borg-[A-Za-z0-9]{10,}\b/g, "[REDACTED_ORG]")
    .replace(/\bproj_[A-Za-z0-9_-]{8,}\b/g, "[REDACTED_PROJ]")
    .replace(/(x-api-key\s*[:=]\s*["']?)([^"'\s,;]+)/gi, "$1[REDACTED]");
}
