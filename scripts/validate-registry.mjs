#!/usr/bin/env node
/**
 * GitOps Registry Validation & Cross-Repo Consistency Gate (`lotok-ai/portok`).
 *
 * Checks:
 * 1. Zero vendor SDK & zero runtime dependency static guard (`check-no-vendor-sdks.mjs`).
 * 2. Strict schema, triplet PolicyProfile(wire_endpoint, provider, model_family),
 *    conditional forcedOverrides safety invariants, official FQDN origins, and sort order
 *    for ALL snapshots under `data/snapshots/*.json`.
 * 3. Canonical JSON + SHA-256 integrity across `data/latest.json` and `src/generated/alpha-registry.ts`.
 * 4. Historical snapshot immutability check against git history (existing snapshots cannot be modified or deleted).
 * 5. Optional `--costok-snapshot <path>` cross-repo listing consistency gate:
 *    asserts 100% symmetric equality of all `(canonical_model_slug, provider_slug)` pairs
 *    between `portok` and `costok`!
 *
 * Usage:
 *   node scripts/validate-registry.mjs
 *   node scripts/validate-registry.mjs --costok-snapshot ../costok/data/snapshots/2026-12-22-alpha-v1.json
 *   node scripts/validate-registry.mjs --base origin/main
 */
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runNoVendorSdkCheck } from "./check-no-vendor-sdks.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..");

function parseArgs(argv) {
  const args = { costokSnapshot: null, baseRef: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--costok-snapshot" && argv[i + 1]) {
      args.costokSnapshot = argv[i + 1];
      i += 1;
    } else if (a === "--base" && argv[i + 1]) {
      args.baseRef = argv[i + 1];
      i += 1;
    }
  }
  return args;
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

function sha256Hex(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

export function checkHistoricalImmutability(baseRef, rootDir = repoRoot) {
  try {
    execFileSync("git", ["rev-parse", "--verify", "HEAD"], {
      cwd: rootDir,
      stdio: "ignore",
    });
  } catch {
    if (baseRef) {
      throw new Error(`Historical immutability check failed: --base "${baseRef}" requested outside a valid git repository`);
    }
    // No commits yet in newly initialized repository.
    return;
  }

  const diffTarget = baseRef ?? "HEAD";
  let statusOutput = "";
  try {
    statusOutput = execFileSync(
      "git",
      ["diff", "--name-status", diffTarget, "--", "data/snapshots/"],
      { cwd: rootDir, encoding: "utf8" },
    );
  } catch (err) {
    if (baseRef) {
      throw new Error(
        `Historical immutability check failed: unable to diff against --base "${baseRef}" (${err instanceof Error ? err.message : String(err)})`,
        { cause: err },
      );
    }
    return;
  }

  const violations = [];
  for (const line of statusOutput.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [status, filePath] = trimmed.split(/\s+/, 2);
    // Only newly Added ('A') snapshots are allowed; Modifying ('M'), Deleting ('D'), or Renaming ('R') historical snapshots is forbidden!
    if (status && status !== "A") {
      violations.push(
        `Historical snapshot immutability violation: ${status} ${filePath} (published snapshots in data/snapshots/ are immutable; add a new snapshot file instead)`,
      );
    }
  }

  if (violations.length > 0) {
    throw new Error(violations.join("\n"));
  }
}

function checkCrossRepoCostokConsistency(portokBundle, costokSnapshotPath) {
  const absCostok = path.resolve(process.cwd(), costokSnapshotPath);
  if (!fs.existsSync(absCostok)) {
    throw new Error(`Cross-repo gate failed: costok snapshot not found at "${absCostok}"`);
  }
  const costokDoc = JSON.parse(fs.readFileSync(absCostok, "utf8"));
  const costokList = Array.isArray(costokDoc.models)
    ? costokDoc.models
    : Array.isArray(costokDoc.entries)
      ? costokDoc.entries
      : null;

  if (!costokList) {
    throw new Error(
      `Cross-repo gate failed: costok snapshot "${absCostok}" has neither "models" nor "entries" array`,
    );
  }

  const portokPairs = new Set(
    portokBundle.models.map((m) => `${m.canonical_model_slug}:${m.provider_slug}`),
  );
  const costokPairs = new Set();
  for (let i = 0; i < costokList.length; i += 1) {
    const item = costokList[i];
    if (!item || typeof item.canonical_model_slug !== "string" || typeof item.provider_slug !== "string") {
      throw new Error(
        `Cross-repo gate failed: costok entry [${i}] missing canonical_model_slug or provider_slug`,
      );
    }
    const pair = `${item.canonical_model_slug}:${item.provider_slug}`;
    if (costokPairs.has(pair)) {
      throw new Error(`Cross-repo gate failed: duplicate pair "${pair}" in costok snapshot`);
    }
    costokPairs.add(pair);
  }

  const missingInCostok = [...portokPairs].filter((p) => !costokPairs.has(p)).toSorted();
  const missingInPortok = [...costokPairs].filter((p) => !portokPairs.has(p)).toSorted();

  if (missingInCostok.length > 0 || missingInPortok.length > 0) {
    const lines = ["Cross-repo listing consistency gate FAILED between portok and costok:"];
    if (missingInCostok.length > 0) {
      lines.push(`  Present in portok but MISSING in costok: ${missingInCostok.join(", ")}`);
    }
    if (missingInPortok.length > 0) {
      lines.push(`  Present in costok but MISSING in portok: ${missingInPortok.join(", ")}`);
    }
    throw new Error(lines.join("\n"));
  }

  console.log(
    `OK: cross-repo consistency verified (${portokPairs.size}/${costokPairs.size} canonical (model, provider) pairs match 100%).`,
  );
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  // 1. Static guard: ZERO vendor JS SDKs & ZERO runtime dependencies
  const sdkViolations = runNoVendorSdkCheck(repoRoot);
  if (sdkViolations.length > 0) {
    throw new Error(`Zero-vendor-SDK guard failed:\n${sdkViolations.map((v) => `  - ${v}`).join("\n")}`);
  }

  // Load compiled dist/registry.js validator if built; otherwise build check fails cleanly.
  const distRegistryPath = path.join(repoRoot, "dist/registry.js");
  if (!fs.existsSync(distRegistryPath)) {
    throw new Error("dist/registry.js not found; run `pnpm run build` before `validate-registry.mjs`");
  }
  const {
    validateRegistryBundle,
    BUNDLED_ALPHA_REGISTRY_BUNDLE,
    BUNDLED_ALPHA_REGISTRY_SHA256,
  } = await import(distRegistryPath);

  // 2. Validate ALL snapshots in data/snapshots/*.json
  const snapshotsDir = path.join(repoRoot, "data/snapshots");
  const snapshotFiles = fs
    .readdirSync(snapshotsDir)
    .filter((f) => f.endsWith(".json"))
    .toSorted();
  if (snapshotFiles.length === 0) {
    throw new Error("No registry snapshots found under data/snapshots/");
  }

  const snapshotsByPath = new Map();
  for (const fileName of snapshotFiles) {
    const relPath = `data/snapshots/${fileName}`;
    const absPath = path.join(repoRoot, relPath);
    const parsed = JSON.parse(fs.readFileSync(absPath, "utf8"));
    const validated = validateRegistryBundle(parsed);
    const canonical = canonicalizeJson(validated);
    const sha256 = sha256Hex(canonical);
    snapshotsByPath.set(relPath, { validated, canonical, sha256 });
    console.log(
      `OK: validated snapshot ${relPath} (${validated.models.length} models, ${Object.keys(validated.policy_profiles).length} policy profiles, sha256=${sha256})`,
    );
  }

  // 3. Validate data/latest.json pointer & generated TS parity
  const latestPath = path.join(repoRoot, "data/latest.json");
  const latest = JSON.parse(fs.readFileSync(latestPath, "utf8"));
  const activeSnapshot = snapshotsByPath.get(latest.snapshot_path);
  if (!activeSnapshot) {
    throw new Error(`data/latest.json points to missing snapshot "${String(latest.snapshot_path)}"`);
  }
  if (latest.sha256 !== activeSnapshot.sha256) {
    throw new Error(
      `data/latest.json sha256 mismatch: expected ${activeSnapshot.sha256}, got ${String(latest.sha256)}`,
    );
  }
  if (latest.bundle_id !== activeSnapshot.validated.bundle_id) {
    throw new Error(
      `data/latest.json bundle_id mismatch: expected "${activeSnapshot.validated.bundle_id}", got "${String(latest.bundle_id)}"`,
    );
  }

  // Verify bundled TS export matches active snapshot byte-for-byte in canonical JSON + SHA-256
  const bundledCanonical = canonicalizeJson(BUNDLED_ALPHA_REGISTRY_BUNDLE);
  const bundledSha = sha256Hex(bundledCanonical);
  if (
    bundledSha !== activeSnapshot.sha256 ||
    BUNDLED_ALPHA_REGISTRY_SHA256 !== activeSnapshot.sha256
  ) {
    throw new Error(
      `src/generated/alpha-registry.ts drift detected (bundled=${bundledSha}, latest=${activeSnapshot.sha256}). Run: pnpm run generate:registry`,
    );
  }

  // Verify exact Alpha 6 providers & 22 canonical pairs on active snapshot
  const providers = new Set(activeSnapshot.validated.models.map((m) => m.provider_slug));
  if (providers.size !== 6) {
    throw new Error(`Expected 6 Alpha providers in active snapshot, got ${providers.size}`);
  }
  if (activeSnapshot.validated.models.length < 22) {
    throw new Error(
      `Expected at least 22 canonical (model, provider) pairs in active snapshot, got ${activeSnapshot.validated.models.length}`,
    );
  }

  // 4. Historical snapshot immutability check
  checkHistoricalImmutability(args.baseRef);

  // 5. Optional cross-repo costok listing consistency gate
  if (args.costokSnapshot) {
    checkCrossRepoCostokConsistency(activeSnapshot.validated, args.costokSnapshot);
  }

  console.log(
    `PASS: portok registry validation complete (bundle=${latest.bundle_id}, sha256=${latest.sha256}).`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
