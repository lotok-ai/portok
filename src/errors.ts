import { redactCredentialStrings } from "./transport.js";
import type {
  AlphaProviderSlug,
  VendorErrorClass,
  VendorErrorClassification,
} from "./types.js";

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

interface ParsedVendorErrorFields {
  readonly code?: string;
  readonly type?: string;
  readonly message: string;
}

function parseVendorErrorBody(body: string | Record<string, unknown> | null | undefined): ParsedVendorErrorFields {
  if (!body) {
    return { message: "" };
  }

  let root: Record<string, unknown> | null = null;
  if (typeof body === "string") {
    const trimmed = body.trim();
    if (trimmed.startsWith("{")) {
      try {
        root = asRecord(JSON.parse(trimmed));
      } catch {
        root = null;
      }
    }
    if (!root) {
      return { message: redactCredentialStrings(trimmed).slice(0, 512) };
    }
  } else {
    root = body;
  }

  // OpenAI / Anthropic / DeepSeek / GLM / Kimi: `{ error: { code, type, message } }`
  const nestedError = asRecord(root["error"]);
  // MiniMax native envelope: `{ base_resp: { status_code, status_msg } }`
  const baseResp = asRecord(root["base_resp"]);

  const rawCode =
    nestedError?.["code"] ??
    root["code"] ??
    baseResp?.["status_code"] ??
    undefined;
  const rawType =
    nestedError?.["type"] ??
    root["type"] ??
    undefined;
  const rawMessage =
    (typeof nestedError?.["message"] === "string" ? nestedError["message"] : undefined) ??
    (typeof baseResp?.["status_msg"] === "string" ? baseResp["status_msg"] : undefined) ??
    (typeof root["message"] === "string" ? root["message"] : undefined) ??
    (typeof root["msg"] === "string" ? root["msg"] : undefined) ??
    "";

  return {
    ...(rawCode !== undefined && rawCode !== null ? { code: String(rawCode) } : {}),
    ...(typeof rawType === "string" && rawType.length > 0 ? { type: rawType } : {}),
    message: redactCredentialStrings(rawMessage).slice(0, 512),
  };
}

function parseRetryAfter(headers?: Headers | null): number | undefined {
  const raw = headers?.get("retry-after")?.trim();
  if (!raw) return undefined;
  if (/^\d{1,6}$/.test(raw)) {
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
  }
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) {
    const deltaSec = Math.ceil((dateMs - Date.now()) / 1000);
    return deltaSec > 0 ? deltaSec : 0;
  }
  return undefined;
}

const SAFETY_CODE_PATTERNS = new Set([
  "content_policy_violation",
  "content_filter",
  "content_exists_risk",
  "safety_block",
  "sensitive_content",
  "high_risk",
  "1301", // GLM / Zhipu sensitive content block
  "1026", // MiniMax input sensitive content
  "1027", // MiniMax output sensitive content
]);

const HARD_CREDENTIAL_CODE_PATTERNS = new Set([
  "invalid_api_key",
  "incorrect_api_key",
  "authentication_error",
  "invalid_authentication_error",
  "permission_error",
  "account_deactivated",
  "account_suspended",
  "insufficient_quota",
  "insufficient_balance",
  "exceeded_current_quota",
  "billing_not_active",
  "billing_hard_limit_reached",
  "billing_error",
  "organization_deactivated",
  // GLM / Zhipu auth & arrears codes
  "1001",
  "1002",
  "1003",
  "1004", // Also MiniMax auth failure
  "1008", // MiniMax insufficient balance
  "1110",
  "1111",
  "1112",
  "1113", // GLM insufficient balance / arrears
  "2049", // MiniMax invalid API key
]);

const RATE_LIMIT_CODE_PATTERNS = new Set([
  "rate_limit_exceeded",
  "rate_limit_error",
  "rate_limit_reached_error",
  "engine_overloaded_error",
  "1302", // GLM concurrency limit
  "1303", // GLM frequency limit
  "1305", // GLM rate limit
  "1002", // MiniMax RPM limit (note: GLM 1002 is auth expired; disambiguated per provider below!)
  "1039", // MiniMax TPM limit
]);

function matchesSafetyMessage(lowerMsg: string): boolean {
  return (
    lowerMsg.includes("content policy") ||
    lowerMsg.includes("content_policy_violation") ||
    lowerMsg.includes("content filtering policy") ||
    lowerMsg.includes("safety system") ||
    lowerMsg.includes("usage policy") ||
    lowerMsg.includes("high risk content") ||
    lowerMsg.includes("sensitive content") ||
    lowerMsg.includes("unsafe or sensitive")
  );
}

function matchesQuotaOrBillingMessage(lowerMsg: string): boolean {
  return (
    lowerMsg.includes("insufficient quota") ||
    lowerMsg.includes("exceeded your current quota") ||
    lowerMsg.includes("credit balance is too low") ||
    lowerMsg.includes("insufficient balance") ||
    lowerMsg.includes("account is not active") ||
    lowerMsg.includes("account suspended") ||
    lowerMsg.includes("account deactivated") ||
    lowerMsg.includes("billing hard limit") ||
    lowerMsg.includes("invalid api key") ||
    lowerMsg.includes("incorrect api key") ||
    lowerMsg.includes("invalid x-api-key")
  );
}

/**
 * Classifies an upstream HTTP error across all 6 Alpha native providers into:
 * - `hard_credential_error` (`401`/`403`/`402`/quota/arrears -> 0ms circuit break on `SupplyKeyDO`)
 * - `safety_block` (`content_policy_violation` / safety moderation -> Ban-Bombing counter)
 * - `rate_limit` (`429` transient rate limit, strictly distinguished from quota exhaustion!)
 * - `upstream_error` (`5xx` / `529` / non-safety `4xx`)
 */
export function classifyVendorError(input: {
  readonly providerSlug: AlphaProviderSlug;
  readonly httpStatus: number;
  readonly body?: string | Record<string, unknown> | null;
  readonly headers?: Headers | null;
}): VendorErrorClassification {
  const { providerSlug, httpStatus } = input;
  const parsed = parseVendorErrorBody(input.body);
  const codeLower = parsed.code?.toLowerCase() ?? "";
  const typeLower = parsed.type?.toLowerCase() ?? "";
  const msgLower = parsed.message.toLowerCase();
  const retryAfterSeconds = parseRetryAfter(input.headers);

  const build = (
    errorClass: VendorErrorClass,
    retryable: boolean,
  ): VendorErrorClassification => ({
    errorClass,
    providerSlug,
    httpStatus,
    triggerCircuitBreak: errorClass === "hard_credential_error",
    incrementBanBombingCounter: errorClass === "safety_block",
    retryable,
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    ...(parsed.code !== undefined ? { vendorCode: parsed.code } : {}),
    ...(parsed.type !== undefined ? { vendorType: parsed.type } : {}),
    sanitizedMessage:
      parsed.message || `Upstream ${providerSlug} returned HTTP ${httpStatus}`,
  });

  // 1. Provider-specific code disambiguation first (e.g. code "1002" is MiniMax RPM vs GLM auth expired).
  if (providerSlug === "minimax") {
    if (codeLower === "1002" || codeLower === "1039") {
      return build("rate_limit", true);
    }
    if (codeLower === "1004" || codeLower === "1008" || codeLower === "2049") {
      return build("hard_credential_error", false);
    }
    if (codeLower === "1026" || codeLower === "1027") {
      return build("safety_block", false);
    }
  }

  if (providerSlug === "glm") {
    if (codeLower === "1301") {
      return build("safety_block", false);
    }
    if (codeLower === "1302" || codeLower === "1303" || codeLower === "1305") {
      return build("rate_limit", true);
    }
    if (
      codeLower === "1001" ||
      codeLower === "1002" ||
      codeLower === "1003" ||
      codeLower === "1004" ||
      codeLower === "1110" ||
      codeLower === "1111" ||
      codeLower === "1112" ||
      codeLower === "1113"
    ) {
      return build("hard_credential_error", false);
    }
  }

  // 2. Explicit safety block (never blame supplier key when buyer trips content policy!).
  if (
    SAFETY_CODE_PATTERNS.has(codeLower) ||
    SAFETY_CODE_PATTERNS.has(typeLower) ||
    (httpStatus >= 400 && httpStatus < 500 && matchesSafetyMessage(msgLower))
  ) {
    return build("safety_block", false);
  }

  // 3. Hard credential / billing / quota exhaustion -> 0ms circuit break!
  if (
    httpStatus === 401 ||
    httpStatus === 402 ||
    httpStatus === 403 ||
    HARD_CREDENTIAL_CODE_PATTERNS.has(codeLower) ||
    HARD_CREDENTIAL_CODE_PATTERNS.has(typeLower) ||
    matchesQuotaOrBillingMessage(msgLower)
  ) {
    return build("hard_credential_error", false);
  }

  // 4. Transient rate limit (429 after ruling out insufficient_quota / billing exhaustion!).
  if (
    httpStatus === 429 ||
    RATE_LIMIT_CODE_PATTERNS.has(codeLower) ||
    RATE_LIMIT_CODE_PATTERNS.has(typeLower)
  ) {
    return build("rate_limit", true);
  }

  // 5. General upstream 5xx / 529 / 4xx error.
  const retryable =
    httpStatus === 408 ||
    httpStatus === 409 ||
    httpStatus >= 500;
  return build("upstream_error", retryable);
}
