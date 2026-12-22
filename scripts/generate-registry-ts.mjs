#!/usr/bin/env node
/**
 * Generates `src/generated/alpha-registry.ts` and updates `data/latest.json`
 * from the Git SSOT snapshot `data/snapshots/2026-12-22-alpha-v1.json`.
 *
 * Usage:
 *   node scripts/generate-registry-ts.mjs --write
 *   node scripts/generate-registry-ts.mjs --check
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..");

const SNAPSHOT_REL_PATH = "data/snapshots/2026-12-22-alpha-v1.json";
const SNAPSHOT_ABS_PATH = path.join(repoRoot, SNAPSHOT_REL_PATH);
const LATEST_ABS_PATH = path.join(repoRoot, "data/latest.json");
const GENERATED_TS_PATH = path.join(repoRoot, "src/generated/alpha-registry.ts");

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

const rawSnapshot = fs.readFileSync(SNAPSHOT_ABS_PATH, "utf8");
const parsedSnapshot = JSON.parse(rawSnapshot);
const canonical = canonicalizeJson(parsedSnapshot);
const sha256 = crypto.createHash("sha256").update(canonical, "utf8").digest("hex");

const latestObj = {
  schema_version: parsedSnapshot.schema_version,
  bundle_id: parsedSnapshot.bundle_id,
  snapshot_path: SNAPSHOT_REL_PATH,
  sha256,
  effective_from_iso: parsedSnapshot.effective_from_iso,
};
const latestText = `${JSON.stringify(latestObj, null, 2)}\n`;

const generatedTs = `// AUTO-GENERATED FROM ${SNAPSHOT_REL_PATH} — DO NOT EDIT MANUALLY.
// Re-generate via: pnpm run generate:registry
import type { PortokRegistryBundle } from "../types.js";

export const BUNDLED_ALPHA_REGISTRY_SHA256 = "${sha256}" as const;

export const BUNDLED_ALPHA_REGISTRY_BUNDLE: PortokRegistryBundle = ${JSON.stringify(parsedSnapshot, null, 2)} as const;
`;

const mode = process.argv.includes("--write") ? "write" : "check";

if (mode === "write") {
  fs.mkdirSync(path.dirname(GENERATED_TS_PATH), { recursive: true });
  fs.writeFileSync(LATEST_ABS_PATH, latestText, "utf8");
  fs.writeFileSync(GENERATED_TS_PATH, generatedTs, "utf8");
  console.log(`Generated latest.json & src/generated/alpha-registry.ts (sha256=${sha256})`);
} else {
  const existingLatest = fs.existsSync(LATEST_ABS_PATH)
    ? fs.readFileSync(LATEST_ABS_PATH, "utf8")
    : "";
  const existingTs = fs.existsSync(GENERATED_TS_PATH)
    ? fs.readFileSync(GENERATED_TS_PATH, "utf8")
    : "";
  if (existingLatest !== latestText || existingTs !== generatedTs) {
    console.error("ERROR: data/latest.json or src/generated/alpha-registry.ts is out of date. Run: pnpm run generate:registry");
    process.exit(1);
  }
  console.log(`OK: generated registry matches SSOT snapshot (sha256=${sha256})`);
}
