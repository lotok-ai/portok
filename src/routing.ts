import {
  ALPHA_PROVIDERS,
  PortokHttpError,
  type AlphaProviderSlug,
  type PortokModelEntry,
  type PortokRegistryBundle,
  type ResolvedRoute,
  type RouteSource,
  type WireEndpoint,
} from "./types.js";

const ALPHA_PROVIDER_SET: ReadonlySet<string> = new Set(ALPHA_PROVIDERS);

const SLUG_REGEX = /^[a-z0-9][a-z0-9._-]{0,127}$/;

/**
 * Standard V1.0 Alpha wire-dialect paths.
 */
export const WIRE_ENDPOINT_PATHS: Readonly<Record<string, WireEndpoint>> =
  Object.freeze({
    "/v1/chat/completions": "openai-chat",
    "/v1/responses": "openai-responses",
    "/anthropic/v1/messages": "anthropic-messages",
  });

/**
 * Stateful or cross-tenant endpoints hard-blocked with `403 Forbidden` (ADR-1 §3.1).
 */
export const HARD_BLOCKED_STATEFUL_PREFIXES: readonly string[] = Object.freeze([
  "/v1/files",
  "/v1/batches",
  "/v1/fine_tuning",
  "/v1/assistants",
  "/v1/threads",
  "/v1/vector_stores",
  "/v1/uploads",
  "/v1/containers",
  "/anthropic/v1/files",
  "/anthropic/v1/messages/batches",
]);

export interface ResolvedWireEndpointPath {
  readonly wireEndpoint: WireEndpoint;
  readonly canonicalPath: string;
  /** Optional provider route extracted from an explicit `/r/<provider>/...` path prefix. */
  readonly pathRoute?: string;
}

/**
 * Resolves and validates an incoming HTTP method + pathname against the Alpha endpoint allowlist.
 *
 * - Hard-blocks stateful/cross-tenant endpoints (`/v1/files`, `/v1/batches`, `/v1/fine_tuning`,
 *   `GET /v1/responses`, `/v1/responses/{id}`, etc.) with `403 Forbidden`.
 * - Allows `POST` to `/v1/chat/completions`, `/v1/responses`, `/anthropic/v1/messages`
 *   (and optional explicit route prefix `/r/<provider>/v1/...` or `/r/<provider>/anthropic/v1/messages`).
 * - Rejects wrong method on allowlisted endpoints with `405`.
 * - Rejects unknown paths with `404`.
 */
export function resolveWireEndpoint(
  method: string,
  pathname: string,
): ResolvedWireEndpointPath {
  const upperMethod = method.toUpperCase();

  let effectivePath = pathname;
  let pathRoute: string | undefined;

  // Support optional path-prefix explicit provider routing: `/r/<provider>/v1/...`
  const prefixMatch = /^\/r\/([a-z0-9._-]+)(\/.*)$/.exec(pathname);
  if (prefixMatch) {
    pathRoute = prefixMatch[1];
    effectivePath = prefixMatch[2] ?? "";
  }

  for (const prefix of HARD_BLOCKED_STATEFUL_PREFIXES) {
    if (effectivePath === prefix || effectivePath.startsWith(`${prefix}/`)) {
      throw new PortokHttpError({
        status: 403,
        code: "stateful_endpoint_blocked",
        message: `Endpoint "${pathname}" is hard-blocked in multi-tenant stateless gateway`,
      });
    }
  }

  if (
    effectivePath.startsWith("/v1/responses/") ||
    (effectivePath === "/v1/responses" && upperMethod !== "POST")
  ) {
    throw new PortokHttpError({
      status: 403,
      code: "stateful_endpoint_blocked",
      message: `Stateful Responses operation "${upperMethod} ${pathname}" is hard-blocked`,
    });
  }

  const wireEndpoint = WIRE_ENDPOINT_PATHS[effectivePath];
  if (!wireEndpoint) {
    throw new PortokHttpError({
      status: 404,
      code: "endpoint_not_found",
      message: `Endpoint "${pathname}" is not in the Alpha allowlist`,
    });
  }

  if (upperMethod !== "POST") {
    throw new PortokHttpError({
      status: 405,
      code: "method_not_allowed",
      message: `Method "${upperMethod}" is not allowed on "${pathname}"; use POST`,
    });
  }

  return {
    wireEndpoint,
    canonicalPath: effectivePath,
    ...(pathRoute !== undefined ? { pathRoute } : {}),
  };
}

/**
 * Formats the normalized V1.0 Alpha primary market contract ID:
 * `<canonical_model_slug>:<provider_slug>:main`.
 */
export function formatMarketId(
  canonicalModelSlug: string,
  providerSlug: AlphaProviderSlug,
): string {
  return `${canonicalModelSlug}:${providerSlug}:main`;
}

export interface ParsedRouteSpec {
  readonly modelSlug?: string;
  readonly providerSlug?: AlphaProviderSlug;
  readonly bucket?: "main";
}

function assertProviderSlug(raw: string, context: string): AlphaProviderSlug {
  if (!ALPHA_PROVIDER_SET.has(raw)) {
    throw new PortokHttpError({
      status: 400,
      code: "unknown_provider",
      message: `Unknown provider "${raw}" in ${context}`,
    });
  }
  return raw as AlphaProviderSlug;
}

/**
 * Parses an explicit route spec from path prefix, `X-Lotok-Route`, or API key default route.
 * Accepted formats:
 * - `<provider_slug>` (e.g. `"deepseek"`)
 * - `<model_slug>:<provider_slug>` (e.g. `"deepseek-v4.1-flash:deepseek"`)
 * - `<model_slug>:<provider_slug>:main` (normalized marketId)
 */
export function parseRouteSpec(raw: string, context: string): ParsedRouteSpec {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 256) {
    throw new PortokHttpError({
      status: 400,
      code: "invalid_route_spec",
      message: `Invalid empty or oversized route specification in ${context}`,
    });
  }

  const parts = trimmed.split(":");
  if (parts.length === 1) {
    const token = parts[0] ?? "";
    if (!ALPHA_PROVIDER_SET.has(token)) {
      throw new PortokHttpError({
        status: 400,
        code: "invalid_route_spec",
        message: `Route "${trimmed}" in ${context} must be "<provider>", "<model>:<provider>", or "<model>:<provider>:main"`,
      });
    }
    return { providerSlug: token as AlphaProviderSlug };
  }

  if (parts.length === 2 || parts.length === 3) {
    const modelSlug = parts[0] ?? "";
    const providerRaw = parts[1] ?? "";
    const bucketRaw = parts[2];

    if (!SLUG_REGEX.test(modelSlug)) {
      throw new PortokHttpError({
        status: 400,
        code: "invalid_route_spec",
        message: `Invalid model slug "${modelSlug}" in ${context}`,
      });
    }
    const providerSlug = assertProviderSlug(providerRaw, context);

    if (parts.length === 3) {
      if (bucketRaw !== "main") {
        throw new PortokHttpError({
          status: 400,
          code: "unsupported_market_bucket",
          message: `Market bucket "${String(bucketRaw)}" in ${context} is not supported in Alpha (only ":main")`,
          provider: providerSlug,
        });
      }
      return { modelSlug, providerSlug, bucket: "main" };
    }
    return { modelSlug, providerSlug };
  }

  throw new PortokHttpError({
    status: 400,
    code: "invalid_route_spec",
    message: `Malformed route specification "${trimmed}" in ${context}`,
  });
}

export interface ParsedModelField {
  readonly modelSlug: string;
  readonly providerSlug?: AlphaProviderSlug;
}

/**
 * Parses the request body's root `"model"` field:
 * - `<canonical_model_slug>` (bare model slug)
 * - `<canonical_model_slug>:<provider_slug>` (explicit provider suffix)
 * - `<canonical_model_slug>:<provider_slug>:main` (explicit marketId suffix)
 */
export function parseBodyModelField(rawModel: string): ParsedModelField {
  const trimmed = rawModel.trim();
  if (trimmed.length === 0 || trimmed.length > 256) {
    throw new PortokHttpError({
      status: 400,
      code: "invalid_model",
      message: 'Field "model" must be a non-empty string (<= 256 chars)',
    });
  }

  const parts = trimmed.split(":");
  if (parts.length === 1) {
    const modelSlug = parts[0] ?? "";
    if (!SLUG_REGEX.test(modelSlug)) {
      throw new PortokHttpError({
        status: 400,
        code: "invalid_model",
        message: `Invalid model identifier "${trimmed}"`,
      });
    }
    return { modelSlug };
  }

  if (parts.length === 2 || parts.length === 3) {
    const modelSlug = parts[0] ?? "";
    const providerRaw = parts[1] ?? "";
    const bucketRaw = parts[2];

    if (!SLUG_REGEX.test(modelSlug)) {
      throw new PortokHttpError({
        status: 400,
        code: "invalid_model",
        message: `Invalid model slug "${modelSlug}" in "model" field`,
      });
    }
    const providerSlug = assertProviderSlug(providerRaw, 'request body "model" suffix');
    if (parts.length === 3 && bucketRaw !== "main") {
      throw new PortokHttpError({
        status: 400,
        code: "unsupported_market_bucket",
        message: `Unsupported market bucket "${String(bucketRaw)}" in "model" field (only ":main" is supported in Alpha)`,
        provider: providerSlug,
      });
    }
    return { modelSlug, providerSlug };
  }

  throw new PortokHttpError({
    status: 400,
    code: "invalid_model",
    message: `Malformed "model" field "${trimmed}"`,
  });
}

export interface ResolveRouteInput {
  readonly wireEndpoint: WireEndpoint;
  readonly rawModel: string;
  readonly pathRoute?: string;
  readonly routeHeader?: string;
  readonly defaultRoute?: string;
  readonly registry: PortokRegistryBundle;
}

/**
 * Deterministic route resolution per ADR-1:
 *   Precedence: `path prefix / X-Lotok-Route > body model:provider suffix > API Key default route`.
 *   Any conflict between explicit route selectors (`pathRoute` vs `X-Lotok-Route`,
 *   or `pathRoute`/`X-Lotok-Route` vs body `model` / `model:provider`) returns `400` Fail-Closed!
 */
export function resolveRoute(input: ResolveRouteInput): ResolvedRoute {
  const parsedBody = parseBodyModelField(input.rawModel);
  const parsedPath = input.pathRoute
    ? parseRouteSpec(input.pathRoute, "URL path prefix")
    : undefined;
  const parsedHeader = input.routeHeader
    ? parseRouteSpec(input.routeHeader, "X-Lotok-Route header")
    : undefined;
  const parsedDefault = input.defaultRoute
    ? parseRouteSpec(input.defaultRoute, "API key default route")
    : undefined;

  // 1. Check conflict between path prefix and X-Lotok-Route header.
  if (parsedPath && parsedHeader) {
    if (
      parsedPath.providerSlug &&
      parsedHeader.providerSlug &&
      parsedPath.providerSlug !== parsedHeader.providerSlug
    ) {
      throw new PortokHttpError({
        status: 400,
        code: "route_conflict",
        message: `Conflicting provider routes: path specifies "${parsedPath.providerSlug}" while X-Lotok-Route specifies "${parsedHeader.providerSlug}"`,
      });
    }
    if (
      parsedPath.modelSlug &&
      parsedHeader.modelSlug &&
      parsedPath.modelSlug !== parsedHeader.modelSlug
    ) {
      throw new PortokHttpError({
        status: 400,
        code: "route_conflict",
        message: `Conflicting model routes: path specifies "${parsedPath.modelSlug}" while X-Lotok-Route specifies "${parsedHeader.modelSlug}"`,
      });
    }
  }

  // 2. Check conflict between BOTH top-tier explicit routes (`path` and `X-Lotok-Route`) and body `model` / `model:provider`.
  const explicitSelectors: ReadonlyArray<{
    readonly source: "path" | "header";
    readonly spec: ParsedRouteSpec;
  }> = [
    ...(parsedPath ? [{ source: "path" as const, spec: parsedPath }] : []),
    ...(parsedHeader ? [{ source: "header" as const, spec: parsedHeader }] : []),
  ];

  for (const { source, spec } of explicitSelectors) {
    if (
      spec.providerSlug &&
      parsedBody.providerSlug &&
      spec.providerSlug !== parsedBody.providerSlug
    ) {
      throw new PortokHttpError({
        status: 400,
        code: "route_conflict",
        message: `Conflicting provider routes: ${source} specifies "${spec.providerSlug}" while body model specifies "${parsedBody.providerSlug}"`,
      });
    }
    if (spec.modelSlug && spec.modelSlug !== parsedBody.modelSlug) {
      throw new PortokHttpError({
        status: 400,
        code: "route_conflict",
        message: `Conflicting model routes: ${source} specifies "${spec.modelSlug}" while body model specifies "${parsedBody.modelSlug}"`,
      });
    }
  }

  const canonicalModelSlug = parsedBody.modelSlug;

  // 3. Determine providerSlug by precedence: path > header > model:provider suffix > defaultRoute > unique registry match.
  let providerSlug: AlphaProviderSlug | undefined;
  let routeSource: RouteSource;

  if (parsedPath?.providerSlug) {
    providerSlug = parsedPath.providerSlug;
    routeSource = "path";
  } else if (parsedHeader?.providerSlug) {
    providerSlug = parsedHeader.providerSlug;
    routeSource = "header";
  } else if (parsedBody.providerSlug) {
    providerSlug = parsedBody.providerSlug;
    routeSource = "model_suffix";
  } else if (parsedDefault?.providerSlug) {
    providerSlug = parsedDefault.providerSlug;
    routeSource = "default_route";
  } else {
    // Unambiguous registry lookup if model exists on exactly 1 provider in the snapshot.
    const matches = input.registry.models.filter(
      (m) => m.canonical_model_slug === canonicalModelSlug,
    );
    if (matches.length === 1 && matches[0]) {
      providerSlug = matches[0].provider_slug;
      routeSource = "unique_registry_match";
    } else if (matches.length > 1) {
      throw new PortokHttpError({
        status: 400,
        code: "ambiguous_model_route",
        message: `Model "${canonicalModelSlug}" is available on multiple providers; specify "<model>:<provider>" or X-Lotok-Route`,
      });
    } else {
      throw new PortokHttpError({
        status: 400,
        code: "unknown_model_route",
        message: `Model "${canonicalModelSlug}" is not in the active portok registry "${input.registry.bundle_id}"`,
      });
    }
  }

  const entry: PortokModelEntry | undefined = input.registry.models.find(
    (m) =>
      m.canonical_model_slug === canonicalModelSlug &&
      m.provider_slug === providerSlug,
  );
  if (!entry) {
    throw new PortokHttpError({
      status: 400,
      code: "unknown_model_route",
      message: `Route "${canonicalModelSlug}:${providerSlug}" is not registered in portok bundle "${input.registry.bundle_id}"`,
      provider: providerSlug,
    });
  }

  if (!entry.wire_endpoints.includes(input.wireEndpoint)) {
    throw new PortokHttpError({
      status: 400,
      code: "unsupported_wire_endpoint",
      message: `Route "${canonicalModelSlug}:${providerSlug}" does not support wire endpoint "${input.wireEndpoint}" (supported: ${entry.wire_endpoints.join(", ")})`,
      provider: providerSlug,
    });
  }

  const profileId = entry.policy_profile_ids[input.wireEndpoint];
  const profile = profileId ? input.registry.policy_profiles[profileId] : undefined;
  if (!profile) {
    throw new PortokHttpError({
      status: 500,
      code: "missing_policy_profile",
      message: `Policy profile "${String(profileId)}" missing for "${canonicalModelSlug}:${providerSlug}" on "${input.wireEndpoint}"`,
      provider: providerSlug,
    });
  }

  return {
    canonicalModelSlug: entry.canonical_model_slug,
    providerSlug: entry.provider_slug,
    upstreamModelId: entry.upstream_model_id,
    modelFamily: entry.model_family,
    wireEndpoint: input.wireEndpoint,
    marketId: formatMarketId(entry.canonical_model_slug, entry.provider_slug),
    routeSource,
    entry,
    profile,
  };
}
