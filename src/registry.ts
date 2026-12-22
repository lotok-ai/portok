import { getWireEndpointUnionRootKeys } from "./allowlist.js";
import { BUNDLED_ALPHA_REGISTRY_BUNDLE, BUNDLED_ALPHA_REGISTRY_SHA256 } from "./generated/alpha-registry.js";
import { computeCanonicalJsonSha256 } from "./sha256.js";
import { assertAllowedUpstreamOrigin, UPSTREAM_TRANSPORT_REGISTRY } from "./transport.js";
import {
  ALPHA_PROVIDERS,
  WIRE_ENDPOINTS,
  type AlphaProviderSlug,
  type PolicyProfile,
  type PortokModelEntry,
  type PortokRegistryBundle,
  type WireEndpoint,
} from "./types.js";

export { BUNDLED_ALPHA_REGISTRY_BUNDLE, BUNDLED_ALPHA_REGISTRY_SHA256 };

const PROVIDER_SET: ReadonlySet<string> = new Set(ALPHA_PROVIDERS);
const WIRE_ENDPOINT_SET: ReadonlySet<string> = new Set(WIRE_ENDPOINTS);
const THINKING_MODE_SET: ReadonlySet<string> = new Set(["none", "anthropic", "toggle"]);
const SLUG_REGEX = /^[a-z0-9][a-z0-9._-]{0,127}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Registry validation failed: "${field}" must be a non-empty string`);
  }
  return value;
}

function assertStringArray(value: unknown, field: string, allowEmpty = true): readonly string[] {
  if (!Array.isArray(value)) {
    throw new Error(`Registry validation failed: "${field}" must be an array of strings`);
  }
  if (!allowEmpty && value.length === 0) {
    throw new Error(`Registry validation failed: "${field}" must be a non-empty array`);
  }
  for (let i = 0; i < value.length; i += 1) {
    if (typeof value[i] !== "string" || value[i].trim().length === 0) {
      throw new Error(`Registry validation failed: "${field}[${i}]" must be a non-empty string`);
    }
  }
  return value as string[];
}

function assertRegionMetadata(value: unknown, field: string): "unknown" | readonly string[] {
  if (value === "unknown") {
    return "unknown";
  }
  return assertStringArray(value, field, false);
}

/**
 * Strictly validates a `PortokRegistryBundle` JSON object, enforcing:
 * - Schema & types
 * - Unique `(canonical_model_slug, provider_slug)` pairs sorted by `(provider_slug, canonical_model_slug)`
 * - Referential integrity between `models[].policy_profile_ids` and `policy_profiles`
 * - Triplet `(wire_endpoint, provider_slug, model_family)` exact alignment
 * - Critical multi-tenant safety invariants:
 *   1. `forced_overrides.store === false` ONLY on `openai` (NEVER on DeepSeek/GLM/Kimi/MiniMax/Anthropic!)
 *   2. `forced_overrides.stream_options_include_usage_when_streaming` MUST be `false` on `openai-responses` & `anthropic-messages`
 *   3. Every `allowed_root_keys` entry MUST belong to the wire endpoint's reviewed safe union allowlist
 *   4. Every `upstream_origins` entry MUST match the hardcoded official FQDN allowlist in `UPSTREAM_TRANSPORT_REGISTRY`
 */
export function validateRegistryBundle(raw: unknown): PortokRegistryBundle {
  if (!isRecord(raw)) {
    throw new Error("Registry validation failed: root must be a JSON object");
  }

  if (raw["schema_version"] !== "1.0.0") {
    throw new Error(`Registry validation failed: unsupported schema_version "${String(raw["schema_version"])}"`);
  }
  assertNonEmptyString(raw["bundle_id"], "bundle_id");
  assertNonEmptyString(raw["engine_version"], "engine_version");
  const effectiveIso = assertNonEmptyString(raw["effective_from_iso"], "effective_from_iso");
  if (!Number.isFinite(Date.parse(effectiveIso))) {
    throw new Error(`Registry validation failed: invalid ISO date "${effectiveIso}"`);
  }

  if (!isRecord(raw["policy_profiles"])) {
    throw new Error('Registry validation failed: "policy_profiles" must be an object');
  }

  const profilesRecord = raw["policy_profiles"];
  const validatedProfiles = new Map<string, PolicyProfile>();

  for (const [profileKey, rawProfile] of Object.entries(profilesRecord)) {
    if (!isRecord(rawProfile)) {
      throw new Error(`Registry validation failed: policy_profiles["${profileKey}"] must be an object`);
    }
    const profileId = assertNonEmptyString(rawProfile["profile_id"], `policy_profiles.${profileKey}.profile_id`);
    if (profileId !== profileKey) {
      throw new Error(`Registry validation failed: profile key "${profileKey}" does not match profile_id "${profileId}"`);
    }
    const wireEndpointRaw = assertNonEmptyString(rawProfile["wire_endpoint"], `${profileId}.wire_endpoint`);
    if (!WIRE_ENDPOINT_SET.has(wireEndpointRaw)) {
      throw new Error(`Registry validation failed: invalid wire_endpoint "${wireEndpointRaw}" in ${profileId}`);
    }
    const wireEndpoint = wireEndpointRaw as WireEndpoint;

    const providerRaw = assertNonEmptyString(rawProfile["provider_slug"], `${profileId}.provider_slug`);
    if (!PROVIDER_SET.has(providerRaw)) {
      throw new Error(`Registry validation failed: invalid provider_slug "${providerRaw}" in ${profileId}`);
    }
    const providerSlug = providerRaw as AlphaProviderSlug;
    const modelFamily = assertNonEmptyString(rawProfile["model_family"], `${profileId}.model_family`);

    const expectedTripletId = `${wireEndpoint}:${providerSlug}:${modelFamily}`;
    if (profileId !== expectedTripletId) {
      throw new Error(
        `Registry validation failed: profile_id "${profileId}" must equal triplet "${expectedTripletId}"`,
      );
    }

    const allowedRootKeys = assertStringArray(rawProfile["allowed_root_keys"], `${profileId}.allowed_root_keys`, false);
    const requiredRootKeys = assertStringArray(rawProfile["required_root_keys"], `${profileId}.required_root_keys`, false);
    assertStringArray(rawProfile["allowed_headers"], `${profileId}.allowed_headers`, false);
    assertStringArray(rawProfile["allowed_anthropic_betas"], `${profileId}.allowed_anthropic_betas`, true);

    const unionRootKeys = getWireEndpointUnionRootKeys(wireEndpoint);
    const allowedSet = new Set<string>();
    for (const key of allowedRootKeys) {
      if (allowedSet.has(key)) {
        throw new Error(`Registry validation failed: duplicate allowed_root_key "${key}" in ${profileId}`);
      }
      if (!unionRootKeys.has(key)) {
        throw new Error(
          `Registry validation failed: root key "${key}" in ${profileId} is not in "${wireEndpoint}" reviewed safe union`,
        );
      }
      allowedSet.add(key);
    }
    for (const req of requiredRootKeys) {
      if (!allowedSet.has(req)) {
        throw new Error(
          `Registry validation failed: required_root_key "${req}" not in allowed_root_keys for ${profileId}`,
        );
      }
    }

    const thinkingMode = assertNonEmptyString(rawProfile["thinking_mode"], `${profileId}.thinking_mode`);
    if (!THINKING_MODE_SET.has(thinkingMode)) {
      throw new Error(`Registry validation failed: invalid thinking_mode "${thinkingMode}" in ${profileId}`);
    }

    for (const boolField of [
      "allow_reasoning_split",
      "allow_message_reasoning_content",
      "allow_cache_control_5m",
      "accept_store_field",
      "accept_stream_options",
    ] as const) {
      if (typeof rawProfile[boolField] !== "boolean") {
        throw new Error(`Registry validation failed: "${profileId}.${boolField}" must be boolean`);
      }
    }

    const forcedOverrides = rawProfile["forced_overrides"];
    if (!isRecord(forcedOverrides)) {
      throw new Error(`Registry validation failed: "${profileId}.forced_overrides" must be an object`);
    }
    if (typeof forcedOverrides["stream_options_include_usage_when_streaming"] !== "boolean") {
      throw new Error(
        `Registry validation failed: "${profileId}.forced_overrides.stream_options_include_usage_when_streaming" must be boolean`,
      );
    }
    const forcedStore = forcedOverrides["store"];
    if (forcedStore !== undefined && forcedStore !== false) {
      throw new Error(`Registry validation failed: "${profileId}.forced_overrides.store" must be false or omitted`);
    }

    // CRITICAL SAFETY INVARIANT 1: NEVER inject or accept OpenAI-specific `store` on non-OpenAI providers!
    if (providerSlug !== "openai") {
      if (forcedStore !== undefined || rawProfile["accept_store_field"] === true || allowedSet.has("store")) {
        throw new Error(
          `Registry validation failed: non-OpenAI profile "${profileId}" MUST NOT set forced_overrides.store or allow "store"`,
        );
      }
    } else {
      if (forcedStore !== false) {
        throw new Error(
          `Registry validation failed: OpenAI profile "${profileId}" MUST enforce forced_overrides.store === false`,
        );
      }
    }

    // CRITICAL SAFETY INVARIANT 2: NEVER inject `stream_options.include_usage` on Responses or Anthropic Messages!
    if (
      (wireEndpoint === "openai-responses" || wireEndpoint === "anthropic-messages") &&
      forcedOverrides["stream_options_include_usage_when_streaming"] === true
    ) {
      throw new Error(
        `Registry validation failed: "${profileId}" MUST NOT inject stream_options.include_usage on "${wireEndpoint}"`,
      );
    }

    const maxBodyBytes = rawProfile["upstream_max_body_bytes"];
    if (typeof maxBodyBytes !== "number" || !Number.isInteger(maxBodyBytes) || maxBodyBytes <= 0) {
      throw new Error(
        `Registry validation failed: "${profileId}.upstream_max_body_bytes" must be a positive integer`,
      );
    }

    if (rawProfile["allowed_reasoning_effort"] !== undefined) {
      assertStringArray(
        rawProfile["allowed_reasoning_effort"],
        `${profileId}.allowed_reasoning_effort`,
        false,
      );
    }

    validatedProfiles.set(profileId, rawProfile as unknown as PolicyProfile);
  }

  if (!Array.isArray(raw["models"]) || raw["models"].length === 0) {
    throw new Error('Registry validation failed: "models" must be a non-empty array');
  }

  const seenPairs = new Set<string>();
  let prevSortKey = "";

  for (let i = 0; i < raw["models"].length; i += 1) {
    const entry = raw["models"][i];
    if (!isRecord(entry)) {
      throw new Error(`Registry validation failed: models[${i}] must be an object`);
    }
    const slug = assertNonEmptyString(entry["canonical_model_slug"], `models[${i}].canonical_model_slug`);
    if (!SLUG_REGEX.test(slug)) {
      throw new Error(`Registry validation failed: invalid canonical_model_slug "${slug}"`);
    }
    const providerRaw = assertNonEmptyString(entry["provider_slug"], `models[${i}].provider_slug`);
    if (!PROVIDER_SET.has(providerRaw)) {
      throw new Error(`Registry validation failed: unknown provider_slug "${providerRaw}"`);
    }
    const providerSlug = providerRaw as AlphaProviderSlug;
    assertNonEmptyString(entry["upstream_model_id"], `models[${i}].upstream_model_id`);
    const modelFamily = assertNonEmptyString(entry["model_family"], `models[${i}].model_family`);

    const pairKey = `${slug}:${providerSlug}`;
    if (seenPairs.has(pairKey)) {
      throw new Error(`Registry validation failed: duplicate (canonical_model_slug, provider_slug) "${pairKey}"`);
    }
    seenPairs.add(pairKey);

    const sortKey = `${providerSlug}\u0000${slug}`;
    if (prevSortKey !== "" && sortKey < prevSortKey) {
      throw new Error(
        `Registry validation failed: models array must be sorted by (provider_slug, canonical_model_slug); out of order at "${providerSlug}/${slug}"`,
      );
    }
    prevSortKey = sortKey;

    const endpoints = assertStringArray(entry["wire_endpoints"], `models[${i}].wire_endpoints`, false);
    const transportSpec = UPSTREAM_TRANSPORT_REGISTRY[providerSlug];
    if (!isRecord(entry["policy_profile_ids"])) {
      throw new Error(`Registry validation failed: models[${i}].policy_profile_ids must be an object`);
    }
    const profileIds = entry["policy_profile_ids"];

    for (const ep of endpoints) {
      if (!WIRE_ENDPOINT_SET.has(ep)) {
        throw new Error(`Registry validation failed: invalid wire_endpoint "${ep}" on "${pairKey}"`);
      }
      const wireEndpoint = ep as WireEndpoint;
      if (!transportSpec.dialectPaths[wireEndpoint]) {
        throw new Error(
          `Registry validation failed: provider "${providerSlug}" transport does not support "${wireEndpoint}" (on "${pairKey}")`,
        );
      }
      const profileId = profileIds[wireEndpoint];
      if (typeof profileId !== "string" || !validatedProfiles.has(profileId)) {
        throw new Error(
          `Registry validation failed: missing policy_profile "${String(profileId)}" for "${pairKey}" × "${wireEndpoint}"`,
        );
      }
      const profile = validatedProfiles.get(profileId);
      if (
        !profile ||
        profile.wire_endpoint !== wireEndpoint ||
        profile.provider_slug !== providerSlug ||
        profile.model_family !== modelFamily
      ) {
        throw new Error(
          `Registry validation failed: policy_profile "${profileId}" triplet mismatch on "${pairKey}"`,
        );
      }
    }

    for (const extraEp of Object.keys(profileIds)) {
      if (!endpoints.includes(extraEp)) {
        throw new Error(
          `Registry validation failed: policy_profile_ids contains undeclared wire_endpoint "${extraEp}" on "${pairKey}"`,
        );
      }
    }

    const origins = assertStringArray(entry["upstream_origins"], `models[${i}].upstream_origins`, false);
    for (const origin of origins) {
      assertAllowedUpstreamOrigin(providerSlug, origin);
    }

    assertRegionMetadata(entry["upstream_region"], `models[${i}].upstream_region`);
    assertRegionMetadata(entry["data_residency"], `models[${i}].data_residency`);
  }

  return raw as unknown as PortokRegistryBundle;
}

export async function computeRegistrySha256(
  bundle: PortokRegistryBundle,
): Promise<string> {
  return computeCanonicalJsonSha256(bundle);
}

export function lookupModelEntry(
  registry: PortokRegistryBundle,
  canonicalModelSlug: string,
  providerSlug: AlphaProviderSlug,
): PortokModelEntry | undefined {
  return registry.models.find(
    (m) =>
      m.canonical_model_slug === canonicalModelSlug &&
      m.provider_slug === providerSlug,
  );
}

export function lookupPolicyProfile(
  registry: PortokRegistryBundle,
  entry: PortokModelEntry,
  wireEndpoint: WireEndpoint,
): PolicyProfile | undefined {
  const profileId = entry.policy_profile_ids[wireEndpoint];
  return profileId ? registry.policy_profiles[profileId] : undefined;
}

export interface PortokRegistryIndex {
  readonly bundle: PortokRegistryBundle;
  readonly byPair: ReadonlyMap<string, PortokModelEntry>;
  readonly byCanonicalSlug: ReadonlyMap<string, readonly PortokModelEntry[]>;
  getEntry(canonicalModelSlug: string, providerSlug: AlphaProviderSlug): PortokModelEntry | undefined;
  getProfile(
    canonicalModelSlug: string,
    providerSlug: AlphaProviderSlug,
    wireEndpoint: WireEndpoint,
  ): PolicyProfile | undefined;
}

/**
 * Builds an O(1) indexed view over a validated `PortokRegistryBundle` for hot-path gateway usage.
 */
export function createRegistryIndex(
  registry: PortokRegistryBundle = BUNDLED_ALPHA_REGISTRY_BUNDLE,
): PortokRegistryIndex {
  const byPair = new Map<string, PortokModelEntry>();
  const bySlugMutable = new Map<string, PortokModelEntry[]>();

  for (const entry of registry.models) {
    byPair.set(`${entry.canonical_model_slug}:${entry.provider_slug}`, entry);
    const list = bySlugMutable.get(entry.canonical_model_slug);
    if (list) {
      list.push(entry);
    } else {
      bySlugMutable.set(entry.canonical_model_slug, [entry]);
    }
  }

  return {
    bundle: registry,
    byPair,
    byCanonicalSlug: bySlugMutable,
    getEntry(canonicalModelSlug, providerSlug) {
      return byPair.get(`${canonicalModelSlug}:${providerSlug}`);
    },
    getProfile(canonicalModelSlug, providerSlug, wireEndpoint) {
      const entry = byPair.get(`${canonicalModelSlug}:${providerSlug}`);
      if (!entry) return undefined;
      return lookupPolicyProfile(registry, entry, wireEndpoint);
    },
  };
}
