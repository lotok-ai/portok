#!/usr/bin/env node
/**
 * STRICT ZERO VENDOR SDK & ZERO RUNTIME DEPENDENCY GUARD (ADR-1 & cicd.md v1.1).
 *
 * Fails closed (exit 1) if:
 * 1. `package.json` declares ANY runtime `dependencies`, or ANY vendor JS SDK in
 *    `devDependencies`/`peerDependencies`/`optionalDependencies`.
 * 2. Any source file in `src/` imports/requires a vendor JS SDK or Node.js built-in
 *    module (`node:*`, `fs`, `path`, `crypto`, `http`, `https`, `buffer`, etc.)
 *    — ensuring 100% pure Web Standard compatibility across Cloudflare Workers,
 *    Node.js LTS, Bun, and Deno.
 * 3. Any file in `scripts/` or `test/` imports/requires a forbidden vendor JS SDK.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..");

export const FORBIDDEN_VENDOR_SDKS = [
  "openai",
  "@anthropic-ai/sdk",
  "@anthropic-ai/bedrock-sdk",
  "@anthropic-ai/vertex-sdk",
  "@google/genai",
  "@google/generative-ai",
  "@google-cloud/vertexai",
  "@aws-sdk/client-bedrock-runtime",
  "@aws-sdk/client-bedrock",
  "cohere-ai",
  "mistralai",
  "@mistralai/mistralai",
  "groq-sdk",
  "together-ai",
  "zhipuai",
  "deepseek-sdk",
  "moonshot-sdk",
  "minimax-sdk",
  "ai",
  "@ai-sdk/openai",
  "@ai-sdk/anthropic",
  "@ai-sdk/deepseek",
  "@ai-sdk/google",
  "langchain",
  "@langchain/core",
  "@langchain/openai",
  "@langchain/anthropic",
];

const FORBIDDEN_VENDOR_PREFIXES = [
  "@anthropic-ai/",
  "@ai-sdk/",
  "@langchain/",
  "@aws-sdk/",
  "@google-cloud/",
];

const NODE_BUILTINS = new Set([
  "assert",
  "buffer",
  "child_process",
  "cluster",
  "crypto",
  "dgram",
  "dns",
  "events",
  "fs",
  "http",
  "http2",
  "https",
  "net",
  "os",
  "path",
  "perf_hooks",
  "process",
  "querystring",
  "readline",
  "stream",
  "string_decoder",
  "timers",
  "tls",
  "tty",
  "url",
  "util",
  "v8",
  "vm",
  "worker_threads",
  "zlib",
]);

function isForbiddenVendorPackage(specifier) {
  const clean = specifier.trim();
  for (const forbidden of FORBIDDEN_VENDOR_SDKS) {
    if (clean === forbidden || clean.startsWith(`${forbidden}/`)) {
      return true;
    }
  }
  for (const prefix of FORBIDDEN_VENDOR_PREFIXES) {
    if (clean.startsWith(prefix)) {
      return true;
    }
  }
  return false;
}

function isNodeBuiltin(specifier) {
  const clean = specifier.trim();
  if (clean.startsWith("node:")) return true;
  const rootPkg = clean.split("/")[0] ?? "";
  return NODE_BUILTINS.has(rootPkg);
}

function walkFiles(dirPath, extensions) {
  const results = [];
  if (!fs.existsSync(dirPath)) return results;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".git") {
        continue;
      }
      results.push(...walkFiles(full, extensions));
    } else if (extensions.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

function extractImportSpecifiers(source) {
  const specifiers = [];
  // Strip single-line and multi-line comments so doc comments don't trigger false positives.
  const withoutComments = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/[^\n]*/g, "$1");

  const patterns = [
    /\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const re of patterns) {
    let match;
    while ((match = re.exec(withoutComments)) !== null) {
      if (match[1]) {
        specifiers.push(match[1]);
      }
    }
  }
  return specifiers;
}

export function runNoVendorSdkCheck(rootDir = repoRoot) {
  const violations = [];

  // 1. Check package.json
  const pkgPath = path.join(rootDir, "package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));

  if (pkg.dependencies && Object.keys(pkg.dependencies).length > 0) {
    violations.push(
      `package.json MUST NOT have runtime dependencies (found: ${Object.keys(pkg.dependencies).join(", ")})`,
    );
  }

  for (const section of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
    const deps = pkg[section];
    if (!deps || typeof deps !== "object") continue;
    for (const [name, version] of Object.entries(deps)) {
      if (isForbiddenVendorPackage(name)) {
        violations.push(`package.json ${section} contains forbidden vendor SDK "${name}"`);
      }
      if (section === "devDependencies" && typeof version === "string") {
        if (/^[\^~><*]/.test(version.trim())) {
          violations.push(
            `package.json devDependencies["${name}"]="${version}" must be pinned to an exact version (no ^ or ~)`,
          );
        }
      }
    }
  }

  // 2. Check src/ (ZERO vendor SDKs AND ZERO Node.js built-ins -> pure Web Standard!)
  const srcFiles = walkFiles(path.join(rootDir, "src"), [".ts", ".js", ".mjs", ".cjs"]);
  for (const file of srcFiles) {
    const rel = path.relative(rootDir, file);
    const content = fs.readFileSync(file, "utf8");
    const specifiers = extractImportSpecifiers(content);
    for (const spec of specifiers) {
      if (isForbiddenVendorPackage(spec)) {
        violations.push(`${rel}: forbidden vendor SDK import "${spec}"`);
      }
      if (isNodeBuiltin(spec)) {
        violations.push(`${rel}: Node.js built-in "${spec}" is forbidden in src/ (must be pure Web Standard)`);
      }
    }
  }

  // 3. Check scripts/ and test/ for vendor SDKs
  for (const dirName of ["scripts", "test"]) {
    const files = walkFiles(path.join(rootDir, dirName), [".ts", ".js", ".mjs", ".cjs"]);
    for (const file of files) {
      const rel = path.relative(rootDir, file);
      if (rel === "scripts/check-no-vendor-sdks.mjs") continue;
      const content = fs.readFileSync(file, "utf8");
      const specifiers = extractImportSpecifiers(content);
      for (const spec of specifiers) {
        if (isForbiddenVendorPackage(spec)) {
          violations.push(`${rel}: forbidden vendor SDK import "${spec}"`);
        }
      }
    }
  }

  return violations;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const violations = runNoVendorSdkCheck(repoRoot);
  if (violations.length > 0) {
    console.error("FAIL: Zero-Vendor-SDK / Pure-Web-Standard guard detected violations:");
    for (const v of violations) {
      console.error(`  - ${v}`);
    }
    process.exit(1);
  }
  console.log("OK: zero vendor JS SDKs, zero runtime dependencies, pure Web Standard src/ verified.");
}
