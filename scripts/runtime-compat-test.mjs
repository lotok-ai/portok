#!/usr/bin/env node
/**
 * Zero-dependency Web Standard runtime compatibility smoke test.
 * Runs identically under Node.js LTS, Bun, Deno, and Cloudflare Workers (`dist/index.js`).
 */
import {
  BUNDLED_ALPHA_REGISTRY_BUNDLE,
  BUNDLED_ALPHA_REGISTRY_SHA256,
  IncrementalSha256,
  buildUpstreamRequestPlan,
  canonicalizeRequestBytes,
  classifyVendorError,
  computeRegistrySha256,
  createSseUsageExtractorTransform,
  validateRegistryBundle,
} from "../dist/index.js";

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

async function main() {
  // 1. Validate bundled registry & Web Crypto SHA-256 parity
  const validated = validateRegistryBundle(BUNDLED_ALPHA_REGISTRY_BUNDLE);
  assert(validated.models.length === 22, `Expected 22 models, got ${validated.models.length}`);
  const computedSha = await computeRegistrySha256(validated);
  assert(
    computedSha === BUNDLED_ALPHA_REGISTRY_SHA256,
    `SHA mismatch: ${computedSha} !== ${BUNDLED_ALPHA_REGISTRY_SHA256}`,
  );

  // 2. Streaming canonicalizer: OpenAI Chat vs DeepSeek Chat conditional store:false & rewrite
  const openaiRes = await canonicalizeRequestBytes(
    JSON.stringify({
      messages: [{ role: "user", content: "hello" }],
      stream: true,
      model: "gpt-4o:openai",
    }),
    { wireEndpoint: "openai-chat", contentEncoding: "identity", chunkSize: 7 },
  );
  const openaiOut = JSON.parse(openaiRes.outputJson);
  assert(openaiOut.model === "gpt-4o", "OpenAI model mismatch");
  assert(openaiOut.store === false, "OpenAI must inject store:false");
  assert(openaiOut.stream_options?.include_usage === true, "OpenAI streaming must inject include_usage");

  const deepseekRes = await canonicalizeRequestBytes(
    JSON.stringify({
      messages: [{ role: "user", content: "hello" }],
      stream: true,
      model: "deepseek-v4.1-flash:deepseek",
    }),
    { wireEndpoint: "openai-chat", contentEncoding: "identity", chunkSize: 5 },
  );
  const deepseekOut = JSON.parse(deepseekRes.outputJson);
  assert(deepseekOut.model === "deepseek-chat", "DeepSeek v4.1-flash must rewrite to deepseek-chat");
  assert(!("store" in deepseekOut), "DeepSeek MUST NOT receive store:false!");
  assert(deepseekOut.stream_options?.include_usage === true, "DeepSeek streaming should inject include_usage");

  // 3. OpenAI Responses must NEVER inject stream_options.include_usage
  const respRes = await canonicalizeRequestBytes(
    JSON.stringify({
      input: "hi",
      stream: true,
      model: "o3:openai",
    }),
    { wireEndpoint: "openai-responses", contentEncoding: "identity", chunkSize: 11 },
  );
  const respOut = JSON.parse(respRes.outputJson);
  assert(respOut.store === false, "Responses must inject store:false");
  assert(!("stream_options" in respOut), "Responses MUST NEVER inject stream_options.include_usage");

  // 4. Streaming SHA-256 matches crypto.subtle
  const hasher = new IncrementalSha256();
  hasher.updateUtf8("lotok-portok-");
  hasher.updateUtf8("web-standard");
  const incHex = hasher.digestHex();
  const subtleDigest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode("lotok-portok-web-standard"),
  );
  const subtleHex = Array.from(new Uint8Array(subtleDigest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  assert(incHex === subtleHex, `IncrementalSha256 mismatch: ${incHex} !== ${subtleHex}`);

  // 5. UpstreamTransportRegistry + SSE Usage Extractor + Vendor Error Classifier
  const plan = buildUpstreamRequestPlan({
    providerSlug: "anthropic",
    wireEndpoint: "anthropic-messages",
    upstreamKey: "sk-ant-test-key-000000",
  });
  assert(plan.url === "https://api.anthropic.com/v1/messages", `Unexpected URL: ${plan.url}`);
  assert(plan.headers.get("x-api-key") === "sk-ant-test-key-000000", "Missing x-api-key");

  let extracted = null;
  const sseHandle = createSseUsageExtractorTransform("anthropic-messages", (r) => {
    extracted = r.usage;
  });
  const ssePayload = [
    'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":120,"output_tokens":1,"cache_read_input_tokens":50}}}\n\n',
    'event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":42}}\n\n',
    'event: message_stop\ndata: {"type":"message_stop"}\n\n',
  ].join("");
  const readable = new ReadableStream({
    start(ctrl) {
      ctrl.enqueue(new TextEncoder().encode(ssePayload));
      ctrl.close();
    },
  });
  const outReader = readable.pipeThrough(sseHandle.transform).getReader();
  while (!(await outReader.read()).done) {
    // drain
  }
  assert(extracted?.inputTokens === 120 && extracted?.outputTokens === 42, "Anthropic SSE usage mismatch");

  const errClass = classifyVendorError({
    providerSlug: "deepseek",
    httpStatus: 402,
    body: JSON.stringify({ error: { message: "Insufficient Balance" } }),
  });
  assert(errClass.errorClass === "hard_credential_error", "DeepSeek 402 must classify as hard_credential_error");

  console.log("OK: pure Web Standard runtime compatibility smoke test passed!");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
