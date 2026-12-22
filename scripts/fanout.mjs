#!/usr/bin/env node
/**
 * 4-Target Immutable SHA-256 GitOps Fanout Script for `lotok-ai/portok`
 * (architecture.md v1.3 ADR-3 & cicd.md v1.1 §7).
 *
 * Publishes ONE Canonical JSON + SHA-256 fingerprint atomically in strict safety order:
 *   1. LDO / `lotok-core` authoritative registry sync FIRST (`ACTIVE`, previous -> `GRACE` 600s)
 *      so `lotok-core` accepts the new SHA before `lotok-gateway` advertises it.
 *   2. `KV_GATEWAY`:
 *      - `portok-bundle:<sha256>` (immutable canonical JSON FIRST)
 *      - `portok-registry:current` (pointer JSON, `cacheTtl: 60`)
 *   3. Public read-only R2 (`registry.lotok.ai` / `lotok-public-catalog`):
 *      - `v1/by-hash/<sha256>.json` (`public, max-age=31536000, immutable` FIRST)
 *      - `v1/latest.json` (`public, s-maxage=60` + `ETag: "<sha256>"` + optional Edge Cache purge)
 *   4. Release Manifest JSON (for GitHub Tagged Release & npm OIDC audit trail)
 *
 * Usage:
 *   node scripts/fanout.mjs --dry-run [--env staging|production] [--snapshot data/snapshots/2026-12-22-alpha-v1.json] [--out-manifest release-manifest.json]
 *   node scripts/fanout.mjs --apply --env production
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..");

function parseArgs(argv) {
  const opts = {
    dryRun: true,
    allowUnconfiguredLdo: false,
    env: process.env.FANOUT_ENV?.trim() || "staging",
    snapshot: null,
    outManifest: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--apply") {
      opts.dryRun = false;
    } else if (a === "--dry-run") {
      opts.dryRun = true;
    } else if (a === "--allow-unconfigured-ldo") {
      opts.allowUnconfiguredLdo = true;
    } else if (a === "--env" && argv[i + 1]) {
      opts.env = argv[i + 1];
      i += 1;
    } else if (a === "--snapshot" && argv[i + 1]) {
      opts.snapshot = argv[i + 1];
      i += 1;
    } else if (a === "--out-manifest" && argv[i + 1]) {
      opts.outManifest = argv[i + 1];
      i += 1;
    }
  }
  if (opts.env !== "staging" && opts.env !== "production") {
    throw new Error(`Invalid --env "${opts.env}" (expected "staging" or "production")`);
  }
  return opts;
}

function canonicalizeJson(value) {
  if (value === null) return "null";
  const t = typeof value;
  if (t === "boolean") return value ? "true" : "false";
  if (t === "number") {
    if (!Number.isFinite(value)) throw new TypeError(`Non-finite number: ${value}`);
    return Object.is(value, -0) ? "0" : JSON.stringify(value);
  }
  if (t === "string") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((v) => (v === undefined ? "null" : canonicalizeJson(v))).join(",")}]`;
  }
  if (t === "object") {
    const keys = Object.keys(value).toSorted();
    const parts = [];
    for (const k of keys) {
      if (value[k] === undefined) continue;
      parts.push(`${JSON.stringify(k)}:${canonicalizeJson(value[k])}`);
    }
    return `{${parts.join(",")}}`;
  }
  throw new TypeError(`Unsupported value type: ${t}`);
}

function optionalAnyEnv(envMap, names) {
  for (const name of names) {
    const val = envMap[name]?.trim();
    if (val) return val;
  }
  return "";
}

function requireAnyEnv(envMap, names) {
  const val = optionalAnyEnv(envMap, names);
  if (!val) {
    const label = names.map((n) => `"${n}"`).join(" or ");
    throw new Error(`Missing required environment variable ${label} for --apply fanout`);
  }
  return val;
}

async function cfApiFetch(fetchImpl, url, init) {
  const res = await fetchImpl(url, init);
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Cloudflare API ${init.method ?? "GET"} ${url} failed (${res.status}): ${body.slice(0, 400)}`);
  }
  return res;
}

export async function executeFanout(opts, deps = {}) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const envMap = deps.env ?? process.env;
  const rootDir = deps.repoRoot ?? repoRoot;
  const targetEnv = opts.env ?? (envMap.FANOUT_ENV?.trim() || "staging");
  if (targetEnv !== "staging" && targetEnv !== "production") {
    throw new Error(`Invalid --env "${targetEnv}" (expected "staging" or "production")`);
  }

  const latestPath = path.join(rootDir, "data/latest.json");
  const latestDoc = JSON.parse(fs.readFileSync(latestPath, "utf8"));
  const snapshotRel = opts.snapshot ?? latestDoc.snapshot_path;
  const snapshotAbs = path.resolve(rootDir, snapshotRel);

  const distRegistryPath = path.join(rootDir, "dist/registry.js");
  if (!fs.existsSync(distRegistryPath)) {
    throw new Error("dist/registry.js not found; run `pnpm run build` first");
  }
  const { validateRegistryBundle } = await import(distRegistryPath);

  const rawBundle = JSON.parse(fs.readFileSync(snapshotAbs, "utf8"));
  const validated = validateRegistryBundle(rawBundle);
  const canonicalJson = canonicalizeJson(validated);
  const sha256 = crypto.createHash("sha256").update(canonicalJson, "utf8").digest("hex");
  const byteLength = Buffer.byteLength(canonicalJson, "utf8");

  if (!opts.snapshot && sha256 !== latestDoc.sha256) {
    throw new Error(`SHA-256 mismatch against data/latest.json: computed=${sha256}, latest=${latestDoc.sha256}`);
  }

  const publicOrigin =
    targetEnv === "production" ? "https://registry.lotok.ai" : "https://registry.lotok.dev";
  const nowIso = new Date().toISOString();

  const latestPointerPayload = canonicalizeJson({
    schema_version: validated.schema_version,
    bundle_id: validated.bundle_id,
    sha256,
    by_hash_url: `${publicOrigin}/v1/by-hash/${sha256}.json`,
    effective_from_iso: validated.effective_from_iso,
    published_at_iso: nowIso,
  });

  const kvPointerPayload = canonicalizeJson({
    schema_version: validated.schema_version,
    bundle_id: validated.bundle_id,
    sha256,
    effective_from_iso: validated.effective_from_iso,
    updated_at_iso: nowIso,
  });

  const coreSyncPayload = canonicalizeJson({
    kind: "portok_registry",
    schema_version: validated.schema_version,
    bundle_id: validated.bundle_id,
    sha256,
    status: "ACTIVE",
    grace_window_seconds: 600,
    bundle_json: canonicalJson,
  });

  const manifest = {
    package: "@lotok-ai/portok",
    environment: targetEnv,
    mode: opts.dryRun ? "dry-run" : "apply",
    schema_version: validated.schema_version,
    bundle_id: validated.bundle_id,
    snapshot_path: snapshotRel,
    sha256,
    canonical_byte_length: byteLength,
    model_count: validated.models.length,
    policy_profile_count: Object.keys(validated.policy_profiles).length,
    generated_at_iso: nowIso,
    publish_order: ["core_ldo_sync", "kv_gateway", "public_r2", "release_manifest"],
    targets: {
      core_ldo_sync: {
        status: "ACTIVE",
        previous_status_transition: "GRACE",
        grace_window_seconds: 600,
        execution_status: opts.dryRun ? "planned" : "pending",
      },
      kv_gateway: {
        bundle_key: `portok-bundle:${sha256}`,
        pointer_key: "portok-registry:current",
        pointer_cache_ttl_seconds: 60,
        execution_status: opts.dryRun ? "planned" : "pending",
      },
      public_r2: {
        origin: publicOrigin,
        bucket:
          optionalAnyEnv(envMap, ["CF_PUBLIC_CATALOG_BUCKET", "PORTOK_PUBLIC_R2_BUCKET"]) ||
          "lotok-public-registry",
        by_hash_key: `v1/by-hash/${sha256}.json`,
        by_hash_cache_control: "public, max-age=31536000, immutable",
        latest_key: "v1/latest.json",
        latest_cache_control: "public, s-maxage=60",
        latest_etag: `"${sha256}"`,
        cache_purged: false,
        execution_status: opts.dryRun ? "planned" : "pending",
      },
      release_manifest: {
        output_path: opts.outManifest ?? "stdout",
      },
    },
  };

  if (!opts.dryRun) {
    // 1. Target 1: LDO / lotok-core authoritative registry sync FIRST
    //    Ensures lotok-core recognizes the new SHA (with GRACE window on previous)
    //    before lotok-gateway or public R2 advertises it!
    const coreSyncUrl = optionalAnyEnv(envMap, [
      "LOTOK_CORE_REGISTRY_SYNC_URL",
      "LOTOK_LDO_PUBLISH_URL",
    ]);
    const coreSyncToken = optionalAnyEnv(envMap, [
      "LOTOK_CORE_SYNC_TOKEN",
      "LOTOK_LDO_PUBLISH_TOKEN",
    ]);
    if (!coreSyncUrl && coreSyncToken) {
      throw new Error(
        'Missing required environment variable "LOTOK_CORE_REGISTRY_SYNC_URL" or "LOTOK_LDO_PUBLISH_URL" when LDO sync token is configured',
      );
    }
    if (coreSyncUrl) {
      const coreHeaders = {
        "Content-Type": "application/json; charset=utf-8",
        "X-Portok-Sha256": sha256,
      };
      if (coreSyncToken) {
        coreHeaders["Authorization"] = `Bearer ${coreSyncToken}`;
      }
      if (envMap.CF_ACCESS_CLIENT_ID && envMap.CF_ACCESS_CLIENT_SECRET) {
        coreHeaders["CF-Access-Client-Id"] = envMap.CF_ACCESS_CLIENT_ID;
        coreHeaders["CF-Access-Client-Secret"] = envMap.CF_ACCESS_CLIENT_SECRET;
      }
      await cfApiFetch(fetchImpl, coreSyncUrl, {
        method: "POST",
        headers: coreHeaders,
        body: coreSyncPayload,
      });
      manifest.targets.core_ldo_sync.execution_status = "ok";
    } else if (opts.allowUnconfiguredLdo === true) {
      manifest.targets.core_ldo_sync.execution_status = "skipped_unconfigured";
      process.stderr.write(
        "WARN: Target 1 (core_ldo_sync) skipped because LOTOK_CORE_REGISTRY_SYNC_URL / LOTOK_LDO_PUBLISH_URL is not configured (--allow-unconfigured-ldo).\n",
      );
    } else {
      requireAnyEnv(envMap, ["LOTOK_CORE_REGISTRY_SYNC_URL", "LOTOK_LDO_PUBLISH_URL"]);
    }

    // 2. Target 2: KV_GATEWAY (write immutable bundle BEFORE flipping current pointer!)
    const accountId = requireAnyEnv(envMap, ["CF_ACCOUNT_ID", "CLOUDFLARE_ACCOUNT_ID"]);
    const kvNamespaceId = requireAnyEnv(envMap, [
      "CF_KV_GATEWAY_NAMESPACE_ID",
      "KV_GATEWAY_NAMESPACE_ID",
    ]);
    const kvToken = requireAnyEnv(envMap, ["CF_KV_PUBLISH_TOKEN", "CF_TOKEN_KV_GATEWAY"]);
    const kvBase = `https://api.cloudflare.com/client/v4/accounts/${accountId}/storage/kv/namespaces/${kvNamespaceId}/values`;

    await cfApiFetch(fetchImpl, `${kvBase}/${encodeURIComponent(`portok-bundle:${sha256}`)}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${kvToken}`,
        "Content-Type": "application/json; charset=utf-8",
      },
      body: canonicalJson,
    });
    await cfApiFetch(fetchImpl, `${kvBase}/${encodeURIComponent("portok-registry:current")}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${kvToken}`,
        "Content-Type": "application/json; charset=utf-8",
      },
      body: kvPointerPayload,
    });
    manifest.targets.kv_gateway.execution_status = "ok";

    // 3. Target 3: Public read-only R2 (`lotok-public-registry` -> registry.lotok.ai)
    //    Uses literal path segments (NO encodeURIComponent on `/` separators!).
    const r2Bucket = requireAnyEnv(envMap, [
      "CF_PUBLIC_CATALOG_BUCKET",
      "PORTOK_PUBLIC_R2_BUCKET",
    ]);
    const r2Token = requireAnyEnv(envMap, ["CF_R2_PUBLISH_TOKEN", "CF_TOKEN_PUBLIC_CATALOG"]);
    const r2Base = `https://api.cloudflare.com/client/v4/accounts/${accountId}/r2/buckets/${encodeURIComponent(r2Bucket)}/objects`;

    await cfApiFetch(fetchImpl, `${r2Base}/v1/by-hash/${sha256}.json`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${r2Token}`,
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=31536000, immutable",
      },
      body: canonicalJson,
    });
    await cfApiFetch(fetchImpl, `${r2Base}/v1/latest.json`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${r2Token}`,
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, s-maxage=60",
      },
      body: latestPointerPayload,
    });

    const zoneId = optionalAnyEnv(envMap, ["CF_PUBLIC_CATALOG_ZONE_ID", "CLOUDFLARE_ZONE_ID"]);
    const cachePurgeToken = optionalAnyEnv(envMap, [
      "CF_TOKEN_CACHE_PURGE",
      "CF_R2_PUBLISH_TOKEN",
      "CF_TOKEN_PUBLIC_CATALOG",
    ]);
    if (zoneId && cachePurgeToken) {
      await cfApiFetch(
        fetchImpl,
        `https://api.cloudflare.com/client/v4/zones/${zoneId}/purge_cache`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${cachePurgeToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ files: [`${publicOrigin}/v1/latest.json`] }),
        },
      );
      manifest.targets.public_r2.cache_purged = true;
    }
    manifest.targets.public_r2.bucket = r2Bucket;
    manifest.targets.public_r2.execution_status = "ok";
  }

  // 4. Target 4: Release Manifest
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  if (opts.outManifest) {
    const outAbs = path.resolve(process.cwd(), opts.outManifest);
    fs.mkdirSync(path.dirname(outAbs), { recursive: true });
    fs.writeFileSync(outAbs, manifestText, "utf8");
  }

  return { manifest, manifestText };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { manifestText } = await executeFanout(opts);
  if (opts.outManifest) {
    console.log(`Wrote 4-target fanout release manifest to ${path.resolve(process.cwd(), opts.outManifest)}`);
  } else {
    console.log(manifestText);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
