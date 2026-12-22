import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { BUNDLED_ALPHA_REGISTRY_BUNDLE, BUNDLED_ALPHA_REGISTRY_SHA256 } from "../src/index.js";

const repoRoot = process.cwd();

describe("Static Guards, Cross-Repo Validator & 4-Target Fanout Scripts", () => {
  it("check-no-vendor-sdks.mjs fails closed on vendor SDK imports, runtime deps, or Node built-ins in src/", async () => {
    const guardUrl = pathToFileURL(
      path.join(repoRoot, "scripts/check-no-vendor-sdks.mjs"),
    ).href;
    const mod = (await import(guardUrl)) as {
      runNoVendorSdkCheck: (rootDir: string) => string[];
    };

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "portok-guard-test-"));
    try {
      fs.mkdirSync(path.join(tmpDir, "src"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpDir, "package.json"),
        JSON.stringify({
          name: "@lotok-ai/portok-fake",
          dependencies: { openai: "4.0.0" },
          devDependencies: { vitest: "^4.1.12" },
        }),
      );
      const badSource = [
        ["import", "Anthropic", "from", '"@anthropic-ai/sdk";'].join(" "),
        ["import", "fs", "from", '"node:fs";'].join(" "),
        "export { Anthropic, fs };",
      ].join("\n");
      fs.writeFileSync(path.join(tmpDir, "src/bad.ts"), badSource);

      const violations = mod.runNoVendorSdkCheck(tmpDir);
      expect(violations.some((v) => v.includes("runtime dependencies"))).toBe(true);
      expect(violations.some((v) => v.includes('forbidden vendor SDK "openai"'))).toBe(true);
      expect(violations.some((v) => v.includes("exact version"))).toBe(true);
      expect(violations.some((v) => v.includes('@anthropic-ai/sdk'))).toBe(true);
      expect(violations.some((v) => v.includes('Node.js built-in "node:fs"'))).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("validate-registry.mjs --costok-snapshot passes on 22 matching pairs and fails closed on any drift", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "portok-cross-repo-"));
    try {
      const matchingPath = path.join(tmpDir, "costok-ok.json");
      fs.writeFileSync(
        matchingPath,
        JSON.stringify({
          schema_version: "1.0.0",
          bundle_id: "2026-12-22-alpha-v1",
          models: BUNDLED_ALPHA_REGISTRY_BUNDLE.models.map((m) => ({
            canonical_model_slug: m.canonical_model_slug,
            provider_slug: m.provider_slug,
          })),
        }),
      );

      const okOut = execFileSync(
        "node",
        ["scripts/validate-registry.mjs", "--costok-snapshot", matchingPath],
        { cwd: repoRoot, encoding: "utf8" },
      );
      expect(okOut).toContain("22/22 canonical (model, provider) pairs match 100%");

      const driftPath = path.join(tmpDir, "costok-drift.json");
      fs.writeFileSync(
        driftPath,
        JSON.stringify({
          schema_version: "1.0.0",
          bundle_id: "2026-12-22-alpha-v1",
          models: BUNDLED_ALPHA_REGISTRY_BUNDLE.models.slice(0, 21).map((m) => ({
            canonical_model_slug: m.canonical_model_slug,
            provider_slug: m.provider_slug,
          })),
        }),
      );

      expect(() =>
        execFileSync(
          "node",
          ["scripts/validate-registry.mjs", "--costok-snapshot", driftPath],
          { cwd: repoRoot, encoding: "utf8", stdio: "pipe" },
        ),
      ).toThrow();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("fanout.mjs --dry-run --env production emits deterministic 4-target manifest with exact SHA-256", () => {
    const out = execFileSync(
      "node",
      ["scripts/fanout.mjs", "--dry-run", "--env", "production"],
      { cwd: repoRoot, encoding: "utf8" },
    );
    const manifest = JSON.parse(out) as {
      package: string;
      environment: string;
      sha256: string;
      model_count: number;
      policy_profile_count: number;
      targets: {
        public_r2: { origin: string; by_hash_key: string; latest_key: string };
        kv_gateway: { bundle_key: string; pointer_key: string };
        core_ldo_sync: { status: string; previous_status_transition: string };
      };
    };

    expect(manifest.package).toBe("@lotok-ai/portok");
    expect(manifest.environment).toBe("production");
    expect(manifest.sha256).toBe(BUNDLED_ALPHA_REGISTRY_SHA256);
    expect(manifest.model_count).toBe(22);
    expect(manifest.policy_profile_count).toBe(28);
    expect(manifest.targets.public_r2.origin).toBe("https://registry.lotok.ai");
    expect(manifest.targets.public_r2.by_hash_key).toBe(
      `v1/by-hash/${BUNDLED_ALPHA_REGISTRY_SHA256}.json`,
    );
    expect(manifest.targets.kv_gateway.bundle_key).toBe(
      `portok-bundle:${BUNDLED_ALPHA_REGISTRY_SHA256}`,
    );
    expect(manifest.targets.kv_gateway.pointer_key).toBe("portok-registry:current");
    expect(manifest.targets.core_ldo_sync.status).toBe("ACTIVE");
    expect(manifest.targets.core_ldo_sync.previous_status_transition).toBe("GRACE");
  });

  it("fanout.mjs --apply syncs LDO/core FIRST, then KV (bundle->pointer), then Public R2 with literal slashes (no %2F)", async () => {
    const fanoutUrl = pathToFileURL(path.join(repoRoot, "scripts/fanout.mjs")).href;
    const mod = (await import(fanoutUrl)) as {
      executeFanout: (
        opts: { dryRun: boolean; env: string; snapshot: string | null; outManifest: string | null },
        deps: {
          fetchImpl: (url: string, init: RequestInit) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;
          env: Record<string, string>;
          repoRoot: string;
        },
      ) => Promise<{ manifest: { publish_order: string[] } }>;
    };

    const calls: Array<{ method: string; url: string }> = [];
    const res = await mod.executeFanout(
      { dryRun: false, env: "production", snapshot: null, outManifest: null },
      {
        repoRoot,
        env: {
          LOTOK_CORE_REGISTRY_SYNC_URL: "https://admin.lotok.ai/internal/registry/sync",
          LOTOK_CORE_SYNC_TOKEN: "sync-token",
          CLOUDFLARE_ACCOUNT_ID: "acc_123",
          KV_GATEWAY_NAMESPACE_ID: "kv_456",
          CF_TOKEN_KV_GATEWAY: "kv-token",
          PORTOK_PUBLIC_R2_BUCKET: "lotok-public-catalog",
          CF_TOKEN_PUBLIC_CATALOG: "r2-token",
          CLOUDFLARE_ZONE_ID: "zone_789",
          CF_TOKEN_CACHE_PURGE: "purge-token",
        },
        fetchImpl: async (url, init) => {
          calls.push({ method: String(init.method ?? "GET"), url });
          return { ok: true, status: 200, text: async () => "{}" };
        },
      },
    );

    expect(res.manifest.publish_order).toEqual([
      "core_ldo_sync",
      "kv_gateway",
      "public_r2",
      "release_manifest",
    ]);
    expect(calls).toEqual([
      // 1. LDO / lotok-core FIRST
      { method: "POST", url: "https://admin.lotok.ai/internal/registry/sync" },
      // 2. KV_GATEWAY immutable bundle BEFORE pointer
      {
        method: "PUT",
        url: `https://api.cloudflare.com/client/v4/accounts/acc_123/storage/kv/namespaces/kv_456/values/${encodeURIComponent(`portok-bundle:${BUNDLED_ALPHA_REGISTRY_SHA256}`)}`,
      },
      {
        method: "PUT",
        url: `https://api.cloudflare.com/client/v4/accounts/acc_123/storage/kv/namespaces/kv_456/values/${encodeURIComponent("portok-registry:current")}`,
      },
      // 3. Public R2 with literal `/` path segments (NO %2F!) + Edge Cache purge
      {
        method: "PUT",
        url: `https://api.cloudflare.com/client/v4/accounts/acc_123/r2/buckets/lotok-public-catalog/objects/v1/by-hash/${BUNDLED_ALPHA_REGISTRY_SHA256}.json`,
      },
      {
        method: "PUT",
        url: "https://api.cloudflare.com/client/v4/accounts/acc_123/r2/buckets/lotok-public-catalog/objects/v1/latest.json",
      },
      {
        method: "POST",
        url: "https://api.cloudflare.com/client/v4/zones/zone_789/purge_cache",
      },
    ]);
    for (const c of calls.slice(3, 5)) {
      expect(c.url).not.toContain("%2F");
      expect(c.url).not.toContain("%2f");
    }
  });

  it("fanout.mjs --apply supports canonical GitHub Actions CF_* env vars and allowUnconfiguredLdo while failing closed otherwise", async () => {
    const fanoutUrl = pathToFileURL(path.join(repoRoot, "scripts/fanout.mjs")).href;
    const mod = (await import(fanoutUrl)) as {
      executeFanout: (
        opts: {
          dryRun: boolean;
          allowUnconfiguredLdo?: boolean;
          env: string;
          snapshot: string | null;
          outManifest: string | null;
        },
        deps: {
          fetchImpl: (url: string, init: RequestInit) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;
          env: Record<string, string>;
          repoRoot: string;
        },
      ) => Promise<{
        manifest: {
          targets: {
            core_ldo_sync: { execution_status: string };
            kv_gateway: { execution_status: string };
            public_r2: { bucket: string; cache_purged: boolean; execution_status: string };
          };
        };
      }>;
    };

    // Strict default fails closed if LDO sync URL is absent
    await expect(
      mod.executeFanout(
        { dryRun: false, env: "production", snapshot: null, outManifest: null },
        {
          repoRoot,
          env: {
            CF_ACCOUNT_ID: "acc_prod",
            CF_KV_GATEWAY_NAMESPACE_ID: "kv_prod",
            CF_KV_PUBLISH_TOKEN: "kv-token",
            CF_PUBLIC_CATALOG_BUCKET: "lotok-public-registry",
            CF_PUBLIC_CATALOG_ZONE_ID: "zone_prod",
            CF_R2_PUBLISH_TOKEN: "r2-token",
          },
          fetchImpl: async () => ({ ok: true, status: 200, text: async () => "{}" }),
        },
      ),
    ).rejects.toThrow("LOTOK_CORE_REGISTRY_SYNC_URL");

    // Partial LDO config (token without URL) MUST still fail closed even when allowUnconfiguredLdo=true
    await expect(
      mod.executeFanout(
        { dryRun: false, allowUnconfiguredLdo: true, env: "production", snapshot: null, outManifest: null },
        {
          repoRoot,
          env: {
            LOTOK_CORE_SYNC_TOKEN: "orphan-token",
            CF_ACCOUNT_ID: "acc_prod",
            CF_KV_GATEWAY_NAMESPACE_ID: "kv_prod",
            CF_KV_PUBLISH_TOKEN: "kv-token",
            CF_PUBLIC_CATALOG_BUCKET: "lotok-public-registry",
            CF_PUBLIC_CATALOG_ZONE_ID: "zone_prod",
            CF_R2_PUBLISH_TOKEN: "r2-token",
          },
          fetchImpl: async () => ({ ok: true, status: 200, text: async () => "{}" }),
        },
      ),
    ).rejects.toThrow("LOTOK_CORE_REGISTRY_SYNC_URL");

    const calls: Array<{ method: string; url: string }> = [];
    const res = await mod.executeFanout(
      { dryRun: false, allowUnconfiguredLdo: true, env: "production", snapshot: null, outManifest: null },
      {
        repoRoot,
        env: {
          CF_ACCOUNT_ID: "acc_prod",
          CF_KV_GATEWAY_NAMESPACE_ID: "kv_prod",
          CF_KV_PUBLISH_TOKEN: "kv-token",
          CF_PUBLIC_CATALOG_BUCKET: "lotok-public-registry",
          CF_PUBLIC_CATALOG_ZONE_ID: "zone_prod",
          CF_R2_PUBLISH_TOKEN: "r2-token",
        },
        fetchImpl: async (url, init) => {
          calls.push({ method: String(init.method ?? "GET"), url });
          return { ok: true, status: 200, text: async () => "{}" };
        },
      },
    );

    expect(res.manifest.targets.core_ldo_sync.execution_status).toBe("skipped_unconfigured");
    expect(res.manifest.targets.kv_gateway.execution_status).toBe("ok");
    expect(res.manifest.targets.public_r2.execution_status).toBe("ok");
    expect(res.manifest.targets.public_r2.bucket).toBe("lotok-public-registry");
    expect(res.manifest.targets.public_r2.cache_purged).toBe(true);
    expect(calls).toEqual([
      {
        method: "PUT",
        url: `https://api.cloudflare.com/client/v4/accounts/acc_prod/storage/kv/namespaces/kv_prod/values/${encodeURIComponent(`portok-bundle:${BUNDLED_ALPHA_REGISTRY_SHA256}`)}`,
      },
      {
        method: "PUT",
        url: `https://api.cloudflare.com/client/v4/accounts/acc_prod/storage/kv/namespaces/kv_prod/values/${encodeURIComponent("portok-registry:current")}`,
      },
      {
        method: "PUT",
        url: `https://api.cloudflare.com/client/v4/accounts/acc_prod/r2/buckets/lotok-public-registry/objects/v1/by-hash/${BUNDLED_ALPHA_REGISTRY_SHA256}.json`,
      },
      {
        method: "PUT",
        url: "https://api.cloudflare.com/client/v4/accounts/acc_prod/r2/buckets/lotok-public-registry/objects/v1/latest.json",
      },
      {
        method: "POST",
        url: "https://api.cloudflare.com/client/v4/zones/zone_prod/purge_cache",
      },
    ]);
  });

  it("fanout.mjs --apply --env staging targets registry.lotok.dev in /v1/latest.json and Cloudflare Cache Purge", async () => {
    const fanoutUrl = pathToFileURL(path.join(repoRoot, "scripts/fanout.mjs")).href;
    const mod = (await import(fanoutUrl)) as {
      executeFanout: (
        opts: {
          dryRun: boolean;
          allowUnconfiguredLdo?: boolean;
          env?: string;
          snapshot: string | null;
          outManifest: string | null;
        },
        deps: {
          fetchImpl: (url: string, init: RequestInit) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;
          env: Record<string, string>;
          repoRoot: string;
        },
      ) => Promise<{
        manifest: {
          environment: string;
          targets: {
            public_r2: { origin: string; cache_purged: boolean; execution_status: string };
          };
        };
      }>;
    };

    const calls: Array<{ method: string; url: string; body: string }> = [];
    const res = await mod.executeFanout(
      { dryRun: false, allowUnconfiguredLdo: true, snapshot: null, outManifest: null },
      {
        repoRoot,
        env: {
          FANOUT_ENV: "staging",
          CF_ACCOUNT_ID: "acc_staging",
          CF_KV_GATEWAY_NAMESPACE_ID: "kv_staging",
          CF_KV_PUBLISH_TOKEN: "kv-token",
          CF_PUBLIC_CATALOG_BUCKET: "lotok-public-registry",
          CF_PUBLIC_CATALOG_ZONE_ID: "zone_lotok_dev",
          CF_R2_PUBLISH_TOKEN: "r2-token",
        },
        fetchImpl: async (url, init) => {
          calls.push({ method: String(init.method ?? "GET"), url, body: String(init.body ?? "") });
          return { ok: true, status: 200, text: async () => "{}" };
        },
      },
    );

    expect(res.manifest.environment).toBe("staging");
    expect(res.manifest.targets.public_r2.origin).toBe("https://registry.lotok.dev");
    expect(res.manifest.targets.public_r2.cache_purged).toBe(true);
    const latestPut = calls.find((c) => c.url.endsWith("/objects/v1/latest.json"));
    expect(latestPut).toBeDefined();
    expect(JSON.parse(latestPut!.body)).toMatchObject({
      by_hash_url: `https://registry.lotok.dev/v1/by-hash/${BUNDLED_ALPHA_REGISTRY_SHA256}.json`,
      sha256: BUNDLED_ALPHA_REGISTRY_SHA256,
    });
    const purgeCall = calls.find((c) => c.url.includes("/zones/zone_lotok_dev/purge_cache"));
    expect(purgeCall).toBeDefined();
    expect(JSON.parse(purgeCall!.body)).toEqual({
      files: ["https://registry.lotok.dev/v1/latest.json"],
    });
  });

  it("validate-registry.mjs historical immutability fails closed on modified or deleted snapshots against --base commit", async () => {
    const validateUrl = pathToFileURL(path.join(repoRoot, "scripts/validate-registry.mjs")).href;
    const mod = (await import(validateUrl)) as {
      checkHistoricalImmutability: (baseRef: string | null, rootDir: string) => void;
    };

    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), "portok-immut-test-"));
    try {
      const git = (...args: string[]): string =>
        execFileSync("git", args, { cwd: tmpRepo, encoding: "utf8" }).trim();

      git("init");
      git("config", "user.email", "test@lotok.ai");
      git("config", "user.name", "lotok-test");
      fs.mkdirSync(path.join(tmpRepo, "data/snapshots"), { recursive: true });
      const snap1 = path.join(tmpRepo, "data/snapshots/2026-12-22-alpha-v1.json");
      fs.writeFileSync(snap1, '{"bundle_id":"2026-12-22-alpha-v1"}\n');
      git("add", ".");
      git("commit", "-m", "init snapshot");
      const baseSha = git("rev-parse", "HEAD");

      // Adding a new snapshot MUST PASS
      const snap2 = path.join(tmpRepo, "data/snapshots/2026-12-23-alpha-v2.json");
      fs.writeFileSync(snap2, '{"bundle_id":"2026-12-23-alpha-v2"}\n');
      git("add", ".");
      git("commit", "-m", "add v2 snapshot");
      expect(() => mod.checkHistoricalImmutability(baseSha, tmpRepo)).not.toThrow();

      // Modifying historical snapshot MUST FAIL CLOSED
      fs.writeFileSync(snap1, '{"bundle_id":"2026-12-22-alpha-v1","tampered":true}\n');
      git("add", ".");
      git("commit", "-m", "mutate v1 snapshot");
      expect(() => mod.checkHistoricalImmutability(baseSha, tmpRepo)).toThrow(
        /Historical snapshot immutability violation: M data\/snapshots\/2026-12-22-alpha-v1\.json/,
      );

      // Deleting historical snapshot MUST FAIL CLOSED
      git("reset", "--hard", baseSha);
      fs.unlinkSync(snap1);
      git("add", ".");
      git("commit", "-m", "delete v1 snapshot");
      expect(() => mod.checkHistoricalImmutability(baseSha, tmpRepo)).toThrow(
        /Historical snapshot immutability violation: D data\/snapshots\/2026-12-22-alpha-v1\.json/,
      );
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });
});
