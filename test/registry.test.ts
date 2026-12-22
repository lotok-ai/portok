import fs from "node:fs";
import path from "node:path";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  BUNDLED_ALPHA_REGISTRY_BUNDLE,
  BUNDLED_ALPHA_REGISTRY_SHA256,
  IncrementalSha256,
  canonicalizeJson,
  computeRegistrySha256,
  computeSha256Hex,
  createRegistryIndex,
  validateRegistryBundle,
  type PortokRegistryBundle,
} from "../src/index.js";

const EXPECTED_22_PAIRS: readonly [string, string, string][] = [
  // [provider_slug, canonical_model_slug, upstream_model_id]
  ["anthropic", "claude-haiku-3-5", "claude-3-5-haiku-20241022"],
  ["anthropic", "claude-opus-4-1", "claude-opus-4-1-20250805"],
  ["anthropic", "claude-sonnet-4", "claude-sonnet-4-20250514"],
  ["anthropic", "claude-sonnet-4-5", "claude-sonnet-4-5-20250929"],
  ["deepseek", "deepseek-chat", "deepseek-chat"],
  ["deepseek", "deepseek-reasoner", "deepseek-reasoner"],
  ["deepseek", "deepseek-v4.1-flash", "deepseek-chat"],
  ["glm", "glm-4.5", "glm-4.5"],
  ["glm", "glm-4.5-air", "glm-4.5-air"],
  ["glm", "glm-4.6", "glm-4.6"],
  ["kimi", "kimi-k2", "kimi-k2-0905-preview"],
  ["kimi", "kimi-k2-thinking", "kimi-k2-thinking"],
  ["minimax", "minimax-m1", "MiniMax-M1"],
  ["minimax", "minimax-m2", "MiniMax-M2"],
  ["openai", "gpt-4.1", "gpt-4.1"],
  ["openai", "gpt-4.1-mini", "gpt-4.1-mini"],
  ["openai", "gpt-4o", "gpt-4o"],
  ["openai", "gpt-4o-mini", "gpt-4o-mini"],
  ["openai", "gpt-5", "gpt-5"],
  ["openai", "gpt-5-mini", "gpt-5-mini"],
  ["openai", "o3", "o3"],
  ["openai", "o4-mini", "o4-mini"],
];

describe("Git SSOT Registry & Canonical SHA-256", () => {
  it("contains all exact 22 (canonical_model_slug, provider_slug) pairs with exact upstream_model_id mappings", () => {
    const validated = validateRegistryBundle(BUNDLED_ALPHA_REGISTRY_BUNDLE);
    expect(validated.models).toHaveLength(22);

    const actual = validated.models.map((m) => [
      m.provider_slug,
      m.canonical_model_slug,
      m.upstream_model_id,
    ]);
    expect(actual).toEqual(EXPECTED_22_PAIRS);

    const index = createRegistryIndex(validated);
    expect(index.byPair.size).toBe(22);
    expect(index.getEntry("deepseek-v4.1-flash", "deepseek")?.upstream_model_id).toBe(
      "deepseek-chat",
    );
    expect(index.getEntry("kimi-k2", "kimi")?.upstream_model_id).toBe(
      "kimi-k2-0905-preview",
    );
    expect(index.getEntry("minimax-m1", "minimax")?.upstream_model_id).toBe("MiniMax-M1");
    expect(index.getEntry("minimax-m2", "minimax")?.upstream_model_id).toBe("MiniMax-M2");
  });

  it("matches data/snapshots/2026-12-22-alpha-v1.json and data/latest.json SHA-256 deterministically", async () => {
    const snapshotPath = path.resolve(
      process.cwd(),
      "data/snapshots/2026-12-22-alpha-v1.json",
    );
    const latestPath = path.resolve(process.cwd(), "data/latest.json");

    const snapshotJson = JSON.parse(fs.readFileSync(snapshotPath, "utf8")) as PortokRegistryBundle;
    const latestJson = JSON.parse(fs.readFileSync(latestPath, "utf8")) as {
      sha256: string;
      bundle_id: string;
      snapshot_path: string;
    };

    const computedFromBundled = await computeRegistrySha256(BUNDLED_ALPHA_REGISTRY_BUNDLE);
    const computedFromDisk = await computeRegistrySha256(snapshotJson);

    expect(computedFromBundled).toBe(BUNDLED_ALPHA_REGISTRY_SHA256);
    expect(computedFromDisk).toBe(BUNDLED_ALPHA_REGISTRY_SHA256);
    expect(latestJson.sha256).toBe(BUNDLED_ALPHA_REGISTRY_SHA256);
    expect(latestJson.bundle_id).toBe("2026-12-22-alpha-v1");
    expect(latestJson.snapshot_path).toBe("data/snapshots/2026-12-22-alpha-v1.json");
  });

  it("canonicalizeJson is key-order invariant", () => {
    const a = { z: 1, a: { d: 4, c: [3, { y: "hi", x: -0 }] } };
    const b = { a: { c: [3, { x: 0, y: "hi" }], d: 4 }, z: 1 };
    expect(canonicalizeJson(a)).toBe(canonicalizeJson(b));
    expect(canonicalizeJson(a)).toBe('{"a":{"c":[3,{"x":0,"y":"hi"}],"d":4},"z":1}');
  });

  it("enforces critical PolicyProfile safety invariants against poisoned registries", () => {
    // 1. Poisoning non-OpenAI provider with forced_overrides.store = false MUST fail!
    const poisonedStore = structuredClone(BUNDLED_ALPHA_REGISTRY_BUNDLE) as unknown as {
      policy_profiles: Record<string, { forced_overrides: { store?: false } }>;
    };
    const deepseekProfile = poisonedStore.policy_profiles["openai-chat:deepseek:deepseek-v3"];
    if (!deepseekProfile) throw new Error("missing deepseek profile");
    deepseekProfile.forced_overrides.store = false;
    expect(() => validateRegistryBundle(poisonedStore)).toThrow(/MUST NOT set forced_overrides\.store/);

    // 2. Poisoning openai-responses with stream_options_include_usage_when_streaming = true MUST fail!
    const poisonedResponses = structuredClone(BUNDLED_ALPHA_REGISTRY_BUNDLE) as unknown as {
      policy_profiles: Record<
        string,
        { forced_overrides: { stream_options_include_usage_when_streaming: boolean } }
      >;
    };
    const respProfile = poisonedResponses.policy_profiles["openai-responses:openai:gpt-4o"];
    if (!respProfile) throw new Error("missing responses profile");
    respProfile.forced_overrides.stream_options_include_usage_when_streaming = true;
    expect(() => validateRegistryBundle(poisonedResponses)).toThrow(
      /MUST NOT inject stream_options\.include_usage/,
    );

    // 3. Poisoning upstream_origins with unauthorized FQDN MUST fail!
    const poisonedOrigin = structuredClone(BUNDLED_ALPHA_REGISTRY_BUNDLE) as unknown as {
      models: Array<{ upstream_origins: string[] }>;
    };
    const firstModel = poisonedOrigin.models[0];
    if (!firstModel) throw new Error("missing first model");
    firstModel.upstream_origins = ["https://evil.attacker.example"];
    expect(() => validateRegistryBundle(poisonedOrigin)).toThrow(/not in the official allowlist/);
  });

  it("IncrementalSha256 matches Web Standard crypto.subtle across arbitrary byte splits", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uint8Array({ minLength: 0, maxLength: 4096 }),
        fc.integer({ min: 1, max: 137 }),
        async (data, chunkSize) => {
          const expected = await computeSha256Hex(data);
          const hasher = new IncrementalSha256();
          for (let i = 0; i < data.byteLength; i += chunkSize) {
            hasher.update(data.subarray(i, Math.min(i + chunkSize, data.byteLength)));
          }
          expect(hasher.digestHex()).toBe(expected);
        },
      ),
      { numRuns: 100 },
    );
  });
});
