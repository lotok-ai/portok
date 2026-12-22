/**
 * Pure Web Standard canonical JSON serializer & SHA-256 helpers.
 * - Uses `crypto.subtle.digest("SHA-256", ...)` for one-shot bundle hashing.
 * - Provides `IncrementalSha256` (FIPS 180-4, O(1) 64-byte state) for streaming
 *   system-prompt hashing across Cloudflare Workers, Node.js LTS, Bun, and Deno
 *   without relying on runtime-proprietary `DigestStream`.
 */

const textEncoder = new TextEncoder();

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.byteLength; i += 1) {
    out += (bytes[i] ?? 0).toString(16).padStart(2, "0");
  }
  return out;
}

/**
 * Deterministic Canonical JSON serializer:
 * - Recursively sorts object keys lexicographically by UTF-16/ASCII code units
 *   (identical to RFC 8785 for ASCII keys).
 * - Compact output (zero whitespace, no trailing newline).
 * - Rejects non-finite numbers (`NaN`, `Infinity`) and root `undefined`.
 */
export function canonicalizeJson(value: unknown): string {
  if (value === undefined) {
    throw new TypeError("Cannot canonicalize undefined root value");
  }
  return serializeCanonical(value);
}

function serializeCanonical(value: unknown): string {
  if (value === null) {
    return "null";
  }
  const type = typeof value;
  if (type === "boolean") {
    return value ? "true" : "false";
  }
  if (type === "number") {
    if (!Number.isFinite(value as number)) {
      throw new TypeError(`Cannot canonicalize non-finite number: ${String(value)}`);
    }
    return Object.is(value, -0) ? "0" : JSON.stringify(value);
  }
  if (type === "string") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    const parts: string[] = [];
    for (let i = 0; i < value.length; i += 1) {
      const item = value[i];
      parts.push(item === undefined ? "null" : serializeCanonical(item));
    }
    return `[${parts.join(",")}]`;
  }
  if (type === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).toSorted();
    const parts: string[] = [];
    for (const key of keys) {
      const prop = record[key];
      if (prop === undefined) {
        continue;
      }
      parts.push(`${JSON.stringify(key)}:${serializeCanonical(prop)}`);
    }
    return `{${parts.join(",")}}`;
  }
  throw new TypeError(`Cannot canonicalize unsupported value type: ${type}`);
}

/**
 * Computes lowercase hex SHA-256 over UTF-8 string or raw bytes using Web Standard `crypto.subtle`.
 */
export async function computeSha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes = typeof input === "string" ? textEncoder.encode(input) : input;
  // Copy into a guaranteed standard ArrayBuffer for strict BufferSource compatibility.
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return bytesToHex(new Uint8Array(digest));
}

/**
 * Computes deterministic SHA-256 fingerprint of any JSON-serializable bundle via `canonicalizeJson`.
 */
export async function computeCanonicalJsonSha256(value: unknown): Promise<string> {
  return computeSha256Hex(canonicalizeJson(value));
}

// ============================================================================
// Pure-TS Streaming FIPS 180-4 SHA-256 (O(1) memory, works in all 4 runtimes)
// ============================================================================

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/**
 * Constant-memory streaming SHA-256 hasher (FIPS 180-4).
 * Consumes arbitrary chunks without buffering the full message in RAM.
 */
export class IncrementalSha256 {
  private readonly h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  private readonly block = new Uint8Array(64);
  private readonly w = new Uint32Array(64);
  private blockPos = 0;
  private totalBytes = 0n;
  private finalized = false;

  public update(chunk: Uint8Array): void {
    if (this.finalized) {
      throw new Error("IncrementalSha256 instance has already been finalized");
    }
    const len = chunk.byteLength;
    if (len === 0) return;

    this.totalBytes += BigInt(len);
    let offset = 0;

    if (this.blockPos > 0) {
      const take = Math.min(64 - this.blockPos, len);
      this.block.set(chunk.subarray(0, take), this.blockPos);
      this.blockPos += take;
      offset += take;
      if (this.blockPos === 64) {
        this.compress(this.block, 0);
        this.blockPos = 0;
      }
    }

    while (offset + 64 <= len) {
      this.compress(chunk, offset);
      offset += 64;
    }

    if (offset < len) {
      const rem = len - offset;
      this.block.set(chunk.subarray(offset), 0);
      this.blockPos = rem;
    }
  }

  public updateUtf8(text: string): void {
    if (text.length === 0) return;
    this.update(textEncoder.encode(text));
  }

  public digestBytes(): Uint8Array {
    if (this.finalized) {
      throw new Error("IncrementalSha256 instance has already been finalized");
    }
    this.finalized = true;

    const totalBits = this.totalBytes * 8n;
    this.block[this.blockPos] = 0x80;
    this.blockPos += 1;

    if (this.blockPos > 56) {
      this.block.fill(0, this.blockPos, 64);
      this.compress(this.block, 0);
      this.blockPos = 0;
    }

    this.block.fill(0, this.blockPos, 56);
    const view = new DataView(this.block.buffer, this.block.byteOffset, 64);
    const highBits = Number((totalBits >> 32n) & 0xffffffffn);
    const lowBits = Number(totalBits & 0xffffffffn);
    view.setUint32(56, highBits, false);
    view.setUint32(60, lowBits, false);
    this.compress(this.block, 0);

    const out = new Uint8Array(32);
    const outView = new DataView(out.buffer);
    for (let i = 0; i < 8; i += 1) {
      outView.setUint32(i * 4, this.h[i] ?? 0, false);
    }
    return out;
  }

  public digestHex(): string {
    return bytesToHex(this.digestBytes());
  }

  private compress(buf: Uint8Array, offset: number): void {
    const w = this.w;
    for (let i = 0; i < 16; i += 1) {
      const j = offset + i * 4;
      w[i] =
        (((buf[j] ?? 0) << 24) |
          ((buf[j + 1] ?? 0) << 16) |
          ((buf[j + 2] ?? 0) << 8) |
          (buf[j + 3] ?? 0)) >>>
        0;
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15] ?? 0;
      const w2 = w[i - 2] ?? 0;
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      w[i] = ((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) >>> 0;
    }

    let a = this.h[0] ?? 0;
    let b = this.h[1] ?? 0;
    let c = this.h[2] ?? 0;
    let d = this.h[3] ?? 0;
    let e = this.h[4] ?? 0;
    let f = this.h[5] ?? 0;
    let g = this.h[6] ?? 0;
    let hh = this.h[7] ?? 0;

    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + (SHA256_K[i] ?? 0) + (w[i] ?? 0)) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    this.h[0] = ((this.h[0] ?? 0) + a) >>> 0;
    this.h[1] = ((this.h[1] ?? 0) + b) >>> 0;
    this.h[2] = ((this.h[2] ?? 0) + c) >>> 0;
    this.h[3] = ((this.h[3] ?? 0) + d) >>> 0;
    this.h[4] = ((this.h[4] ?? 0) + e) >>> 0;
    this.h[5] = ((this.h[5] ?? 0) + f) >>> 0;
    this.h[6] = ((this.h[6] ?? 0) + g) >>> 0;
    this.h[7] = ((this.h[7] ?? 0) + hh) >>> 0;
  }
}
