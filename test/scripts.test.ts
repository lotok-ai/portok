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
});
