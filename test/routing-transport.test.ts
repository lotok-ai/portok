import { describe, expect, it } from "vitest";
import {
  BUNDLED_ALPHA_REGISTRY_BUNDLE,
  PortokHttpError,
  assertAllowedUpstreamOrigin,
  buildUpstreamRequestPlan,
  formatMarketId,
  redactCredentialStrings,
  resolveRoute,
  resolveWireEndpoint,
  sanitizeRequestHeaders,
  sanitizeUpstreamResponseHeaders,
} from "../src/index.js";

describe("Route Resolution & Endpoint Allowlist", () => {
  it("allows the 3 Alpha POST endpoints and optional /r/<provider> prefix, hard-blocking stateful endpoints", () => {
    expect(resolveWireEndpoint("POST", "/v1/chat/completions")).toEqual({
      wireEndpoint: "openai-chat",
      canonicalPath: "/v1/chat/completions",
    });
    expect(resolveWireEndpoint("POST", "/v1/responses")).toEqual({
      wireEndpoint: "openai-responses",
      canonicalPath: "/v1/responses",
    });
    expect(resolveWireEndpoint("POST", "/anthropic/v1/messages")).toEqual({
      wireEndpoint: "anthropic-messages",
      canonicalPath: "/anthropic/v1/messages",
    });
    expect(resolveWireEndpoint("POST", "/r/deepseek/v1/chat/completions")).toEqual({
      wireEndpoint: "openai-chat",
      canonicalPath: "/v1/chat/completions",
      pathRoute: "deepseek",
    });

    for (const [method, p] of [
      ["GET", "/v1/files"],
      ["POST", "/v1/files"],
      ["POST", "/v1/batches"],
      ["POST", "/v1/fine_tuning/jobs"],
      ["GET", "/v1/responses"],
      ["GET", "/v1/responses/resp_123"],
      ["DELETE", "/v1/responses/resp_123"],
      ["POST", "/anthropic/v1/files"],
      ["POST", "/anthropic/v1/messages/batches"],
    ] as const) {
      expect(() => resolveWireEndpoint(method, p)).toThrow(PortokHttpError);
      try {
        resolveWireEndpoint(method, p);
      } catch (err) {
        expect((err as PortokHttpError).status).toBe(403);
        expect((err as PortokHttpError).code).toBe("stateful_endpoint_blocked");
      }
    }

    expect(() => resolveWireEndpoint("GET", "/v1/chat/completions")).toThrow(/Method "GET"/);
    expect(() => resolveWireEndpoint("POST", "/v1/embeddings")).toThrow(/not in the Alpha allowlist/);
  });

  it("enforces deterministic precedence: path/X-Lotok-Route > model:provider suffix > API Key default route", () => {
    // 1. Path prefix wins when body has bare model
    const rPath = resolveRoute({
      wireEndpoint: "openai-chat",
      rawModel: "deepseek-v4.1-flash",
      pathRoute: "deepseek",
      defaultRoute: "openai",
      registry: BUNDLED_ALPHA_REGISTRY_BUNDLE,
    });
    expect(rPath.providerSlug).toBe("deepseek");
    expect(rPath.upstreamModelId).toBe("deepseek-chat");
    expect(rPath.marketId).toBe("deepseek-v4.1-flash:deepseek:main");
    expect(rPath.routeSource).toBe("path");

    // 2. X-Lotok-Route header wins over API Key default route
    const rHeader = resolveRoute({
      wireEndpoint: "openai-chat",
      rawModel: "kimi-k2",
      routeHeader: "kimi-k2:kimi",
      defaultRoute: "openai",
      registry: BUNDLED_ALPHA_REGISTRY_BUNDLE,
    });
    expect(rHeader.providerSlug).toBe("kimi");
    expect(rHeader.upstreamModelId).toBe("kimi-k2-0905-preview");
    expect(rHeader.marketId).toBe("kimi-k2:kimi:main");
    expect(rHeader.routeSource).toBe("header");

    // 3. Body model:provider suffix wins over API Key default route (no conflict!)
    const rSuffix = resolveRoute({
      wireEndpoint: "openai-chat",
      rawModel: "minimax-m2:minimax",
      defaultRoute: "openai",
      registry: BUNDLED_ALPHA_REGISTRY_BUNDLE,
    });
    expect(rSuffix.providerSlug).toBe("minimax");
    expect(rSuffix.upstreamModelId).toBe("MiniMax-M2");
    expect(rSuffix.marketId).toBe("minimax-m2:minimax:main");
    expect(rSuffix.routeSource).toBe("model_suffix");

    // 4. API Key default route applies when no higher-precedence selector is present
    const rDefault = resolveRoute({
      wireEndpoint: "openai-chat",
      rawModel: "gpt-4o-mini",
      defaultRoute: "openai",
      registry: BUNDLED_ALPHA_REGISTRY_BUNDLE,
    });
    expect(rDefault.providerSlug).toBe("openai");
    expect(rDefault.marketId).toBe(formatMarketId("gpt-4o-mini", "openai"));
    expect(rDefault.routeSource).toBe("default_route");
  });

  it("returns 400 Fail-Closed on route conflicts or incompatible dialects", () => {
    const conflicts: Array<Parameters<typeof resolveRoute>[0]> = [
      // path vs header provider mismatch
      {
        wireEndpoint: "openai-chat",
        rawModel: "gpt-4o",
        pathRoute: "openai",
        routeHeader: "deepseek",
        registry: BUNDLED_ALPHA_REGISTRY_BUNDLE,
      },
      // header vs body model:provider suffix mismatch
      {
        wireEndpoint: "openai-chat",
        rawModel: "gpt-4o:openai",
        routeHeader: "deepseek",
        registry: BUNDLED_ALPHA_REGISTRY_BUNDLE,
      },
      // header explicit model vs body model mismatch
      {
        wireEndpoint: "openai-chat",
        rawModel: "gpt-4o-mini:openai",
        routeHeader: "gpt-4o:openai",
        registry: BUNDLED_ALPHA_REGISTRY_BUNDLE,
      },
      // provider-only pathRoute + header explicit model conflict with body model (MUST NOT drop header model!)
      {
        wireEndpoint: "openai-chat",
        rawModel: "gpt-4o-mini:openai",
        pathRoute: "openai",
        routeHeader: "gpt-4o:openai",
        registry: BUNDLED_ALPHA_REGISTRY_BUNDLE,
      },
      // explicit model pathRoute + provider-only header conflict with body model
      {
        wireEndpoint: "openai-chat",
        rawModel: "gpt-4o-mini:openai",
        pathRoute: "gpt-4o:openai",
        routeHeader: "openai",
        registry: BUNDLED_ALPHA_REGISTRY_BUNDLE,
      },
      // unsupported dialect: Anthropic on openai-chat
      {
        wireEndpoint: "openai-chat",
        rawModel: "claude-sonnet-4-5:anthropic",
        registry: BUNDLED_ALPHA_REGISTRY_BUNDLE,
      },
      // unsupported dialect: DeepSeek on openai-responses
      {
        wireEndpoint: "openai-responses",
        rawModel: "deepseek-chat:deepseek",
        registry: BUNDLED_ALPHA_REGISTRY_BUNDLE,
      },
      // unsupported dialect: OpenAI on anthropic-messages
      {
        wireEndpoint: "anthropic-messages",
        rawModel: "gpt-4o:openai",
        registry: BUNDLED_ALPHA_REGISTRY_BUNDLE,
      },
      // unsupported Alpha market bucket
      {
        wireEndpoint: "openai-chat",
        rawModel: "gpt-4o:openai:30d",
        registry: BUNDLED_ALPHA_REGISTRY_BUNDLE,
      },
    ];

    for (const input of conflicts) {
      let caught: unknown;
      try {
        resolveRoute(input);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(PortokHttpError);
      expect((caught as PortokHttpError).status).toBe(400);
    }
  });
});

describe("Declarative UpstreamTransportRegistry & Header Hygiene", () => {
  it("builds official HTTPS URLs and auth headers for all 6 Alpha providers without vendor SDKs", () => {
    const openaiPlan = buildUpstreamRequestPlan({
      providerSlug: "openai",
      wireEndpoint: "openai-responses",
      upstreamKey: "sk-proj-test-key",
      contentLength: 128,
    });
    expect(openaiPlan.url).toBe("https://api.openai.com/v1/responses");
    expect(openaiPlan.headers.get("authorization")).toBe("Bearer sk-proj-test-key");
    expect(openaiPlan.headers.get("content-length")).toBe("128");

    const anthropicPlan = buildUpstreamRequestPlan({
      providerSlug: "anthropic",
      wireEndpoint: "anthropic-messages",
      upstreamKey: "sk-ant-test-key",
      anthropicVersion: "2023-06-01",
      anthropicBeta: "prompt-caching-2024-07-31",
    });
    expect(anthropicPlan.url).toBe("https://api.anthropic.com/v1/messages");
    expect(anthropicPlan.headers.get("x-api-key")).toBe("sk-ant-test-key");
    expect(anthropicPlan.headers.get("anthropic-version")).toBe("2023-06-01");
    expect(anthropicPlan.headers.get("anthropic-beta")).toBe("prompt-caching-2024-07-31");

    const glmCnPlan = buildUpstreamRequestPlan({
      providerSlug: "glm",
      wireEndpoint: "openai-chat",
      upstreamKey: "glm-secret",
      preferredOrigin: "https://open.bigmodel.cn",
    });
    expect(glmCnPlan.url).toBe("https://open.bigmodel.cn/api/paas/v4/chat/completions");
    expect(glmCnPlan.headers.get("authorization")).toBe("Bearer glm-secret");

    const kimiCnPlan = buildUpstreamRequestPlan({
      providerSlug: "kimi",
      wireEndpoint: "anthropic-messages",
      upstreamKey: "kimi-secret",
      preferredOrigin: "https://api.moonshot.cn",
    });
    expect(kimiCnPlan.url).toBe("https://api.moonshot.cn/anthropic/v1/messages");
    expect(kimiCnPlan.headers.get("x-api-key")).toBe("kimi-secret");

    const minimaxCnPlan = buildUpstreamRequestPlan({
      providerSlug: "minimax",
      wireEndpoint: "openai-chat",
      upstreamKey: "mm-secret",
      preferredOrigin: "https://api.minimaxi.com",
    });
    expect(minimaxCnPlan.url).toBe("https://api.minimaxi.com/v1/chat/completions");
  });

  it("blocks SSRF / non-official origins fail-closed", () => {
    for (const badOrigin of [
      "http://api.openai.com",
      "https://api.openai.com:8443",
      "https://user:pass@api.openai.com",
      "https://169.254.169.254",
      "https://api.openai.com.evil.com",
      "https://api.anthropic.com", // wrong provider
    ]) {
      expect(() => assertAllowedUpstreamOrigin("openai", badOrigin)).toThrow(PortokHttpError);
    }
  });

  it("strips sensitive upstream response headers and redacts credentials", () => {
    const rawHeaders = new Headers({
      "content-type": "text/event-stream; charset=utf-8",
      "retry-after": "15",
      "openai-organization": "org-1234567890abcd",
      "openai-project": "proj_secret",
      "anthropic-organization-id": "ant-org-xyz",
      "x-request-id": "req_upstream_secret",
      "x-ratelimit-remaining-tokens": "99999",
      "set-cookie": "session=evil",
      "cf-ray": "1234567890-SJC",
      "x-unknown-vendor-header": "should-be-dropped",
    });
    const clean = sanitizeUpstreamResponseHeaders(rawHeaders);
    expect(clean.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(clean.get("retry-after")).toBe("15");
    expect(clean.get("openai-organization")).toBeNull();
    expect(clean.get("openai-project")).toBeNull();
    expect(clean.get("anthropic-organization-id")).toBeNull();
    expect(clean.get("x-request-id")).toBeNull();
    expect(clean.get("x-ratelimit-remaining-tokens")).toBeNull();
    expect(clean.get("set-cookie")).toBeNull();
    expect(clean.get("cf-ray")).toBeNull();
    expect(clean.get("x-unknown-vendor-header")).toBeNull();

    const redacted = redactCredentialStrings(
      "Auth failed: Bearer sk-1234567890abcdef and sk-ant-api03-secretkey123 for org-AbCdEf123456 key ltk_buyer12345678",
    );
    expect(redacted).not.toContain("sk-1234567890abcdef");
    expect(redacted).not.toContain("sk-ant-api03-secretkey123");
    expect(redacted).not.toContain("org-AbCdEf123456");
    expect(redacted).not.toContain("ltk_buyer12345678");
  });

  it("enforces strict request header allowlist and anthropic-beta filtering", () => {
    const ok = sanitizeRequestHeaders(
      new Headers({
        "content-type": "application/json; charset=utf-8",
        "anthropic-version": "2023-06-01",
        "anthropic-beta": "prompt-caching-2024-07-31, interleaved-thinking-2025-05-14",
        "x-lotok-route": "claude-sonnet-4-5:anthropic",
      }),
      "anthropic-messages",
    );
    expect(ok.anthropicBeta).toBe("prompt-caching-2024-07-31,interleaved-thinking-2025-05-14");

    // Reject 2x variable-price beta
    expect(() =>
      sanitizeRequestHeaders(
        new Headers({
          "content-type": "application/json",
          "anthropic-beta": "context-1m-2025-08-07",
        }),
        "anthropic-messages",
      ),
    ).toThrow(/not in the stateless Alpha allowlist/);

    // Reject anthropic-beta on openai-chat
    expect(() =>
      sanitizeRequestHeaders(
        new Headers({
          "content-type": "application/json",
          "anthropic-beta": "prompt-caching-2024-07-31",
        }),
        "openai-chat",
      ),
    ).toThrow(/not allowed on "openai-chat"/);
  });
});
