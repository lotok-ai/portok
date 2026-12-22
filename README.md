# `@lotok-ai/portok`

**Zero-dependency Web Standard wire-protocol mover, streaming RFC 8259 anti-smuggling canonicalizer, and GitOps versioned model-mapping / triplet `PolicyProfile` registry for [lotok](https://lotok.ai).**

> **Honest Proof Boundary (ADR-5)**: This open-source repository and its immutable public registry prove that lotok's wire-protocol rules, Unknown-Field-Deny allowlist policies, conditional `forcedOverrides`, and `(canonical_model_slug, provider_slug) -> upstream_model_id` mappings are transparent and auditable. Open-source wire rules alone do not independently prove upstream model authenticity; upstream authenticity is enforced by lotok's closed-source supplier onboarding, hardcoded official FQDN allowlist, Zero-Plaintext-Egress custody, and audit pipeline.

## Core Design Principles

1. **Strict Zero Vendor JS SDKs & Zero Runtime Dependencies**:
   - NEVER imports `openai`, `@anthropic-ai/sdk`, or any vendor SDK (enforced by `scripts/check-no-vendor-sdks.mjs`).
   - Uses pure Web Standard APIs (`ReadableStream`, `TransformStream`, `DecompressionStream`, `TextDecoder`, `Headers`, `crypto.subtle`) — runs identically on **Cloudflare Workers**, **Node.js LTS**, **Bun**, and **Deno**.
2. **Decoupled `wire_endpoint` × `provider` × `model_family` Triplet `PolicyProfile`**:
   - **6 Alpha native providers**: `openai`, `anthropic`, `deepseek`, `glm`, `kimi`, `minimax`.
   - **3 standard wire dialects**:
     - `openai-chat` (`POST /v1/chat/completions`)
     - `openai-responses` (`POST /v1/responses`)
     - `anthropic-messages` (`POST /anthropic/v1/messages`)
   - **22 canonical `(canonical_model_slug, provider_slug)` pairs** (100% aligned with [`@lotok-ai/costok`](https://github.com/lotok-ai/costok)).
   - **Conditional `forcedOverrides`**:
     - `openai` + `openai-chat`: `{ store: false }` + `stream_options: { include_usage: true }` ONLY when `stream === true`.
     - `openai` + `openai-responses`: `{ store: false }` ONLY (**NEVER** injects `stream_options.include_usage`).
     - `anthropic` + `anthropic-messages`: NO `store`, NO `stream_options`; permits 5m `cache_control` (rejects `ttl: "1h"`), preserves `thinking`/`redacted_thinking` verbatim, allowlists `anthropic-beta`.
     - `deepseek` / `glm` / `kimi` / `minimax` on `openai-chat`: **NEVER injects `store: false`**; conditionally injects `stream_options: { include_usage: true }` only where supported when `stream === true`; permits each provider's declared native reasoning fields (`thinking` toggle, `reasoning_split`, `reasoning_content`).
3. **Streaming RFC 8259 Anti-Smuggling Canonicalizer (`O(1)` Memory for 100+ MB Payloads)**:
   - Rejects duplicate keys, `\uXXXX` Unicode key-escape smuggling (`"\u0062ackground"`), trailing garbage, invalid UTF-8, depth > 64, and gzip compression bombs.
   - Re-serializes output from allowlist constants rather than passing raw input bytes through.
   - **`O(1)` streaming `model:provider` rewrite**: suppresses root `"model"` during scan and emits rewritten `"model":"<upstream_model_id>"` + triplet `forcedOverrides` at root `}` closure.
   - **Trailing `"model"` in 100 MB payloads**: validates against the wire endpoint's reviewed safe union during streaming while tracking `O(1)` `seenRootKeys` and compact control flags, then executes exact triplet `PolicyProfile` intersection validation at root `}` closure.
4. **Declarative `UpstreamTransportRegistry`, Bounded-Memory Usage Extractor & 6-Provider Error Classifier**:
   - Hardcoded official HTTPS FQDN allowlists (SSRF-proof), auth formatting (`Bearer` vs `x-api-key` + `anthropic-version`), strict response header allowlist + credential redaction.
   - Bounded-memory SSE & JSON usage extractors for `openai-chat`, `openai-responses` (`response.completed`), and `anthropic-messages` (`message_start` + `message_delta`).
   - 6-provider error classifier (`hard_credential_error`, `safety_block`, `rate_limit`, `upstream_error`).

## Git SSOT & 4-Target Immutable SHA-256 Fanout

- Active snapshot: [`data/snapshots/2026-12-22-alpha-v1.json`](./data/snapshots/2026-12-22-alpha-v1.json)
- Latest pointer: [`data/latest.json`](./data/latest.json)

```bash
pnpm run verify
pnpm run validate:registry -- --costok-snapshot ../costok/data/snapshots/2026-12-22-alpha-v1.json
pnpm run fanout:dry-run
```

## License

MIT © 2026 lotok-ai
