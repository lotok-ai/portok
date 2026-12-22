// AUTO-GENERATED FROM data/snapshots/2026-12-22-alpha-v1.json — DO NOT EDIT MANUALLY.
// Re-generate via: pnpm run generate:registry
import type { PortokRegistryBundle } from "../types.js";

export const BUNDLED_ALPHA_REGISTRY_SHA256 = "d695b3219f46338450a1548cd36fbd0b0d5afaf4e1410c02539fdad824e14cea" as const;

export const BUNDLED_ALPHA_REGISTRY_BUNDLE: PortokRegistryBundle = {
  "schema_version": "1.0.0",
  "bundle_id": "2026-12-22-alpha-v1",
  "engine_version": "0.1.0",
  "effective_from_iso": "2026-12-22T00:00:00Z",
  "models": [
    {
      "canonical_model_slug": "claude-haiku-3-5",
      "provider_slug": "anthropic",
      "upstream_model_id": "claude-3-5-haiku-20241022",
      "model_family": "claude-3.5-haiku",
      "wire_endpoints": [
        "anthropic-messages"
      ],
      "policy_profile_ids": {
        "anthropic-messages": "anthropic-messages:anthropic:claude-3.5-haiku"
      },
      "upstream_origins": [
        "https://api.anthropic.com"
      ],
      "upstream_region": [
        "us"
      ],
      "data_residency": [
        "US"
      ]
    },
    {
      "canonical_model_slug": "claude-opus-4-1",
      "provider_slug": "anthropic",
      "upstream_model_id": "claude-opus-4-1-20250805",
      "model_family": "claude-4",
      "wire_endpoints": [
        "anthropic-messages"
      ],
      "policy_profile_ids": {
        "anthropic-messages": "anthropic-messages:anthropic:claude-4"
      },
      "upstream_origins": [
        "https://api.anthropic.com"
      ],
      "upstream_region": [
        "us"
      ],
      "data_residency": [
        "US"
      ]
    },
    {
      "canonical_model_slug": "claude-sonnet-4",
      "provider_slug": "anthropic",
      "upstream_model_id": "claude-sonnet-4-20250514",
      "model_family": "claude-4",
      "wire_endpoints": [
        "anthropic-messages"
      ],
      "policy_profile_ids": {
        "anthropic-messages": "anthropic-messages:anthropic:claude-4"
      },
      "upstream_origins": [
        "https://api.anthropic.com"
      ],
      "upstream_region": [
        "us"
      ],
      "data_residency": [
        "US"
      ]
    },
    {
      "canonical_model_slug": "claude-sonnet-4-5",
      "provider_slug": "anthropic",
      "upstream_model_id": "claude-sonnet-4-5-20250929",
      "model_family": "claude-4",
      "wire_endpoints": [
        "anthropic-messages"
      ],
      "policy_profile_ids": {
        "anthropic-messages": "anthropic-messages:anthropic:claude-4"
      },
      "upstream_origins": [
        "https://api.anthropic.com"
      ],
      "upstream_region": [
        "us"
      ],
      "data_residency": [
        "US"
      ]
    },
    {
      "canonical_model_slug": "deepseek-chat",
      "provider_slug": "deepseek",
      "upstream_model_id": "deepseek-chat",
      "model_family": "deepseek-v3",
      "wire_endpoints": [
        "openai-chat",
        "anthropic-messages"
      ],
      "policy_profile_ids": {
        "openai-chat": "openai-chat:deepseek:deepseek-v3",
        "anthropic-messages": "anthropic-messages:deepseek:deepseek-v3"
      },
      "upstream_origins": [
        "https://api.deepseek.com"
      ],
      "upstream_region": [
        "cn"
      ],
      "data_residency": [
        "CN"
      ]
    },
    {
      "canonical_model_slug": "deepseek-reasoner",
      "provider_slug": "deepseek",
      "upstream_model_id": "deepseek-reasoner",
      "model_family": "deepseek-r1",
      "wire_endpoints": [
        "openai-chat",
        "anthropic-messages"
      ],
      "policy_profile_ids": {
        "openai-chat": "openai-chat:deepseek:deepseek-r1",
        "anthropic-messages": "anthropic-messages:deepseek:deepseek-r1"
      },
      "upstream_origins": [
        "https://api.deepseek.com"
      ],
      "upstream_region": [
        "cn"
      ],
      "data_residency": [
        "CN"
      ]
    },
    {
      "canonical_model_slug": "deepseek-v4.1-flash",
      "provider_slug": "deepseek",
      "upstream_model_id": "deepseek-chat",
      "model_family": "deepseek-v4-flash",
      "wire_endpoints": [
        "openai-chat",
        "anthropic-messages"
      ],
      "policy_profile_ids": {
        "openai-chat": "openai-chat:deepseek:deepseek-v4-flash",
        "anthropic-messages": "anthropic-messages:deepseek:deepseek-v4-flash"
      },
      "upstream_origins": [
        "https://api.deepseek.com"
      ],
      "upstream_region": [
        "cn"
      ],
      "data_residency": [
        "CN"
      ]
    },
    {
      "canonical_model_slug": "glm-4.5",
      "provider_slug": "glm",
      "upstream_model_id": "glm-4.5",
      "model_family": "glm-4.5",
      "wire_endpoints": [
        "openai-chat",
        "anthropic-messages"
      ],
      "policy_profile_ids": {
        "openai-chat": "openai-chat:glm:glm-4.5",
        "anthropic-messages": "anthropic-messages:glm:glm-4.5"
      },
      "upstream_origins": [
        "https://api.z.ai",
        "https://open.bigmodel.cn"
      ],
      "upstream_region": [
        "cn",
        "global"
      ],
      "data_residency": "unknown"
    },
    {
      "canonical_model_slug": "glm-4.5-air",
      "provider_slug": "glm",
      "upstream_model_id": "glm-4.5-air",
      "model_family": "glm-4.5",
      "wire_endpoints": [
        "openai-chat",
        "anthropic-messages"
      ],
      "policy_profile_ids": {
        "openai-chat": "openai-chat:glm:glm-4.5",
        "anthropic-messages": "anthropic-messages:glm:glm-4.5"
      },
      "upstream_origins": [
        "https://api.z.ai",
        "https://open.bigmodel.cn"
      ],
      "upstream_region": [
        "cn",
        "global"
      ],
      "data_residency": "unknown"
    },
    {
      "canonical_model_slug": "glm-4.6",
      "provider_slug": "glm",
      "upstream_model_id": "glm-4.6",
      "model_family": "glm-4.6",
      "wire_endpoints": [
        "openai-chat",
        "anthropic-messages"
      ],
      "policy_profile_ids": {
        "openai-chat": "openai-chat:glm:glm-4.6",
        "anthropic-messages": "anthropic-messages:glm:glm-4.6"
      },
      "upstream_origins": [
        "https://api.z.ai",
        "https://open.bigmodel.cn"
      ],
      "upstream_region": [
        "cn",
        "global"
      ],
      "data_residency": "unknown"
    },
    {
      "canonical_model_slug": "kimi-k2",
      "provider_slug": "kimi",
      "upstream_model_id": "kimi-k2-0905-preview",
      "model_family": "kimi-k2",
      "wire_endpoints": [
        "openai-chat",
        "anthropic-messages"
      ],
      "policy_profile_ids": {
        "openai-chat": "openai-chat:kimi:kimi-k2",
        "anthropic-messages": "anthropic-messages:kimi:kimi-k2"
      },
      "upstream_origins": [
        "https://api.moonshot.ai",
        "https://api.moonshot.cn"
      ],
      "upstream_region": [
        "cn",
        "global"
      ],
      "data_residency": "unknown"
    },
    {
      "canonical_model_slug": "kimi-k2-thinking",
      "provider_slug": "kimi",
      "upstream_model_id": "kimi-k2-thinking",
      "model_family": "kimi-k2-thinking",
      "wire_endpoints": [
        "openai-chat",
        "anthropic-messages"
      ],
      "policy_profile_ids": {
        "openai-chat": "openai-chat:kimi:kimi-k2-thinking",
        "anthropic-messages": "anthropic-messages:kimi:kimi-k2-thinking"
      },
      "upstream_origins": [
        "https://api.moonshot.ai",
        "https://api.moonshot.cn"
      ],
      "upstream_region": [
        "cn",
        "global"
      ],
      "data_residency": "unknown"
    },
    {
      "canonical_model_slug": "minimax-m1",
      "provider_slug": "minimax",
      "upstream_model_id": "MiniMax-M1",
      "model_family": "minimax-m1",
      "wire_endpoints": [
        "openai-chat",
        "anthropic-messages"
      ],
      "policy_profile_ids": {
        "openai-chat": "openai-chat:minimax:minimax-m1",
        "anthropic-messages": "anthropic-messages:minimax:minimax-m1"
      },
      "upstream_origins": [
        "https://api.minimax.io",
        "https://api.minimaxi.com"
      ],
      "upstream_region": [
        "cn",
        "global"
      ],
      "data_residency": "unknown"
    },
    {
      "canonical_model_slug": "minimax-m2",
      "provider_slug": "minimax",
      "upstream_model_id": "MiniMax-M2",
      "model_family": "minimax-m2",
      "wire_endpoints": [
        "openai-chat",
        "anthropic-messages"
      ],
      "policy_profile_ids": {
        "openai-chat": "openai-chat:minimax:minimax-m2",
        "anthropic-messages": "anthropic-messages:minimax:minimax-m2"
      },
      "upstream_origins": [
        "https://api.minimax.io",
        "https://api.minimaxi.com"
      ],
      "upstream_region": [
        "cn",
        "global"
      ],
      "data_residency": "unknown"
    },
    {
      "canonical_model_slug": "gpt-4.1",
      "provider_slug": "openai",
      "upstream_model_id": "gpt-4.1",
      "model_family": "gpt-4.1",
      "wire_endpoints": [
        "openai-chat",
        "openai-responses"
      ],
      "policy_profile_ids": {
        "openai-chat": "openai-chat:openai:gpt-4.1",
        "openai-responses": "openai-responses:openai:gpt-4.1"
      },
      "upstream_origins": [
        "https://api.openai.com"
      ],
      "upstream_region": [
        "us"
      ],
      "data_residency": [
        "US"
      ]
    },
    {
      "canonical_model_slug": "gpt-4.1-mini",
      "provider_slug": "openai",
      "upstream_model_id": "gpt-4.1-mini",
      "model_family": "gpt-4.1",
      "wire_endpoints": [
        "openai-chat",
        "openai-responses"
      ],
      "policy_profile_ids": {
        "openai-chat": "openai-chat:openai:gpt-4.1",
        "openai-responses": "openai-responses:openai:gpt-4.1"
      },
      "upstream_origins": [
        "https://api.openai.com"
      ],
      "upstream_region": [
        "us"
      ],
      "data_residency": [
        "US"
      ]
    },
    {
      "canonical_model_slug": "gpt-4o",
      "provider_slug": "openai",
      "upstream_model_id": "gpt-4o",
      "model_family": "gpt-4o",
      "wire_endpoints": [
        "openai-chat",
        "openai-responses"
      ],
      "policy_profile_ids": {
        "openai-chat": "openai-chat:openai:gpt-4o",
        "openai-responses": "openai-responses:openai:gpt-4o"
      },
      "upstream_origins": [
        "https://api.openai.com"
      ],
      "upstream_region": [
        "us"
      ],
      "data_residency": [
        "US"
      ]
    },
    {
      "canonical_model_slug": "gpt-4o-mini",
      "provider_slug": "openai",
      "upstream_model_id": "gpt-4o-mini",
      "model_family": "gpt-4o",
      "wire_endpoints": [
        "openai-chat",
        "openai-responses"
      ],
      "policy_profile_ids": {
        "openai-chat": "openai-chat:openai:gpt-4o",
        "openai-responses": "openai-responses:openai:gpt-4o"
      },
      "upstream_origins": [
        "https://api.openai.com"
      ],
      "upstream_region": [
        "us"
      ],
      "data_residency": [
        "US"
      ]
    },
    {
      "canonical_model_slug": "gpt-5",
      "provider_slug": "openai",
      "upstream_model_id": "gpt-5",
      "model_family": "gpt-5",
      "wire_endpoints": [
        "openai-chat",
        "openai-responses"
      ],
      "policy_profile_ids": {
        "openai-chat": "openai-chat:openai:gpt-5",
        "openai-responses": "openai-responses:openai:gpt-5"
      },
      "upstream_origins": [
        "https://api.openai.com"
      ],
      "upstream_region": [
        "us"
      ],
      "data_residency": [
        "US"
      ]
    },
    {
      "canonical_model_slug": "gpt-5-mini",
      "provider_slug": "openai",
      "upstream_model_id": "gpt-5-mini",
      "model_family": "gpt-5",
      "wire_endpoints": [
        "openai-chat",
        "openai-responses"
      ],
      "policy_profile_ids": {
        "openai-chat": "openai-chat:openai:gpt-5",
        "openai-responses": "openai-responses:openai:gpt-5"
      },
      "upstream_origins": [
        "https://api.openai.com"
      ],
      "upstream_region": [
        "us"
      ],
      "data_residency": [
        "US"
      ]
    },
    {
      "canonical_model_slug": "o3",
      "provider_slug": "openai",
      "upstream_model_id": "o3",
      "model_family": "o-series",
      "wire_endpoints": [
        "openai-chat",
        "openai-responses"
      ],
      "policy_profile_ids": {
        "openai-chat": "openai-chat:openai:o-series",
        "openai-responses": "openai-responses:openai:o-series"
      },
      "upstream_origins": [
        "https://api.openai.com"
      ],
      "upstream_region": [
        "us"
      ],
      "data_residency": [
        "US"
      ]
    },
    {
      "canonical_model_slug": "o4-mini",
      "provider_slug": "openai",
      "upstream_model_id": "o4-mini",
      "model_family": "o-series",
      "wire_endpoints": [
        "openai-chat",
        "openai-responses"
      ],
      "policy_profile_ids": {
        "openai-chat": "openai-chat:openai:o-series",
        "openai-responses": "openai-responses:openai:o-series"
      },
      "upstream_origins": [
        "https://api.openai.com"
      ],
      "upstream_region": [
        "us"
      ],
      "data_residency": [
        "US"
      ]
    }
  ],
  "policy_profiles": {
    "anthropic-messages:anthropic:claude-3.5-haiku": {
      "profile_id": "anthropic-messages:anthropic:claude-3.5-haiku",
      "wire_endpoint": "anthropic-messages",
      "provider_slug": "anthropic",
      "model_family": "claude-3.5-haiku",
      "allowed_root_keys": [
        "max_tokens",
        "messages",
        "model",
        "stop_sequences",
        "stream",
        "system",
        "temperature",
        "tool_choice",
        "tools",
        "top_k",
        "top_p"
      ],
      "required_root_keys": [
        "max_tokens",
        "messages",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "anthropic-version",
        "anthropic-beta",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [
        "prompt-caching-2024-07-31",
        "token-efficient-tools-2025-02-19"
      ],
      "thinking_mode": "none",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": false,
      "allow_cache_control_5m": true,
      "accept_store_field": false,
      "accept_stream_options": false,
      "forced_overrides": {
        "stream_options_include_usage_when_streaming": false
      },
      "upstream_max_body_bytes": 134217728
    },
    "anthropic-messages:anthropic:claude-4": {
      "profile_id": "anthropic-messages:anthropic:claude-4",
      "wire_endpoint": "anthropic-messages",
      "provider_slug": "anthropic",
      "model_family": "claude-4",
      "allowed_root_keys": [
        "max_tokens",
        "messages",
        "model",
        "stop_sequences",
        "stream",
        "system",
        "temperature",
        "thinking",
        "tool_choice",
        "tools",
        "top_k",
        "top_p"
      ],
      "required_root_keys": [
        "max_tokens",
        "messages",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "anthropic-version",
        "anthropic-beta",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [
        "interleaved-thinking-2025-05-14",
        "output-128k-2025-02-19",
        "prompt-caching-2024-07-31",
        "token-efficient-tools-2025-02-19"
      ],
      "thinking_mode": "anthropic",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": false,
      "allow_cache_control_5m": true,
      "accept_store_field": false,
      "accept_stream_options": false,
      "forced_overrides": {
        "stream_options_include_usage_when_streaming": false
      },
      "upstream_max_body_bytes": 134217728
    },
    "anthropic-messages:deepseek:deepseek-r1": {
      "profile_id": "anthropic-messages:deepseek:deepseek-r1",
      "wire_endpoint": "anthropic-messages",
      "provider_slug": "deepseek",
      "model_family": "deepseek-r1",
      "allowed_root_keys": [
        "max_tokens",
        "messages",
        "model",
        "stop_sequences",
        "stream",
        "system",
        "temperature",
        "thinking",
        "tool_choice",
        "tools",
        "top_k",
        "top_p"
      ],
      "required_root_keys": [
        "max_tokens",
        "messages",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "anthropic-version",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "thinking_mode": "anthropic",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": false,
      "allow_cache_control_5m": true,
      "accept_store_field": false,
      "accept_stream_options": false,
      "forced_overrides": {
        "stream_options_include_usage_when_streaming": false
      },
      "upstream_max_body_bytes": 33554432
    },
    "anthropic-messages:deepseek:deepseek-v3": {
      "profile_id": "anthropic-messages:deepseek:deepseek-v3",
      "wire_endpoint": "anthropic-messages",
      "provider_slug": "deepseek",
      "model_family": "deepseek-v3",
      "allowed_root_keys": [
        "max_tokens",
        "messages",
        "model",
        "stop_sequences",
        "stream",
        "system",
        "temperature",
        "tool_choice",
        "tools",
        "top_k",
        "top_p"
      ],
      "required_root_keys": [
        "max_tokens",
        "messages",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "anthropic-version",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "thinking_mode": "none",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": false,
      "allow_cache_control_5m": true,
      "accept_store_field": false,
      "accept_stream_options": false,
      "forced_overrides": {
        "stream_options_include_usage_when_streaming": false
      },
      "upstream_max_body_bytes": 33554432
    },
    "anthropic-messages:deepseek:deepseek-v4-flash": {
      "profile_id": "anthropic-messages:deepseek:deepseek-v4-flash",
      "wire_endpoint": "anthropic-messages",
      "provider_slug": "deepseek",
      "model_family": "deepseek-v4-flash",
      "allowed_root_keys": [
        "max_tokens",
        "messages",
        "model",
        "stop_sequences",
        "stream",
        "system",
        "temperature",
        "thinking",
        "tool_choice",
        "tools",
        "top_k",
        "top_p"
      ],
      "required_root_keys": [
        "max_tokens",
        "messages",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "anthropic-version",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "thinking_mode": "anthropic",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": false,
      "allow_cache_control_5m": true,
      "accept_store_field": false,
      "accept_stream_options": false,
      "forced_overrides": {
        "stream_options_include_usage_when_streaming": false
      },
      "upstream_max_body_bytes": 33554432
    },
    "anthropic-messages:glm:glm-4.5": {
      "profile_id": "anthropic-messages:glm:glm-4.5",
      "wire_endpoint": "anthropic-messages",
      "provider_slug": "glm",
      "model_family": "glm-4.5",
      "allowed_root_keys": [
        "max_tokens",
        "messages",
        "model",
        "stop_sequences",
        "stream",
        "system",
        "temperature",
        "thinking",
        "tool_choice",
        "tools",
        "top_k",
        "top_p"
      ],
      "required_root_keys": [
        "max_tokens",
        "messages",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "anthropic-version",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "thinking_mode": "anthropic",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": false,
      "allow_cache_control_5m": true,
      "accept_store_field": false,
      "accept_stream_options": false,
      "forced_overrides": {
        "stream_options_include_usage_when_streaming": false
      },
      "upstream_max_body_bytes": 33554432
    },
    "anthropic-messages:glm:glm-4.6": {
      "profile_id": "anthropic-messages:glm:glm-4.6",
      "wire_endpoint": "anthropic-messages",
      "provider_slug": "glm",
      "model_family": "glm-4.6",
      "allowed_root_keys": [
        "max_tokens",
        "messages",
        "model",
        "stop_sequences",
        "stream",
        "system",
        "temperature",
        "thinking",
        "tool_choice",
        "tools",
        "top_k",
        "top_p"
      ],
      "required_root_keys": [
        "max_tokens",
        "messages",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "anthropic-version",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "thinking_mode": "anthropic",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": false,
      "allow_cache_control_5m": true,
      "accept_store_field": false,
      "accept_stream_options": false,
      "forced_overrides": {
        "stream_options_include_usage_when_streaming": false
      },
      "upstream_max_body_bytes": 33554432
    },
    "anthropic-messages:kimi:kimi-k2": {
      "profile_id": "anthropic-messages:kimi:kimi-k2",
      "wire_endpoint": "anthropic-messages",
      "provider_slug": "kimi",
      "model_family": "kimi-k2",
      "allowed_root_keys": [
        "max_tokens",
        "messages",
        "model",
        "stop_sequences",
        "stream",
        "system",
        "temperature",
        "tool_choice",
        "tools",
        "top_k",
        "top_p"
      ],
      "required_root_keys": [
        "max_tokens",
        "messages",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "anthropic-version",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "thinking_mode": "none",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": false,
      "allow_cache_control_5m": true,
      "accept_store_field": false,
      "accept_stream_options": false,
      "forced_overrides": {
        "stream_options_include_usage_when_streaming": false
      },
      "upstream_max_body_bytes": 33554432
    },
    "anthropic-messages:kimi:kimi-k2-thinking": {
      "profile_id": "anthropic-messages:kimi:kimi-k2-thinking",
      "wire_endpoint": "anthropic-messages",
      "provider_slug": "kimi",
      "model_family": "kimi-k2-thinking",
      "allowed_root_keys": [
        "max_tokens",
        "messages",
        "model",
        "stop_sequences",
        "stream",
        "system",
        "temperature",
        "thinking",
        "tool_choice",
        "tools",
        "top_k",
        "top_p"
      ],
      "required_root_keys": [
        "max_tokens",
        "messages",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "anthropic-version",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "thinking_mode": "anthropic",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": false,
      "allow_cache_control_5m": true,
      "accept_store_field": false,
      "accept_stream_options": false,
      "forced_overrides": {
        "stream_options_include_usage_when_streaming": false
      },
      "upstream_max_body_bytes": 33554432
    },
    "anthropic-messages:minimax:minimax-m1": {
      "profile_id": "anthropic-messages:minimax:minimax-m1",
      "wire_endpoint": "anthropic-messages",
      "provider_slug": "minimax",
      "model_family": "minimax-m1",
      "allowed_root_keys": [
        "max_tokens",
        "messages",
        "model",
        "stop_sequences",
        "stream",
        "system",
        "temperature",
        "thinking",
        "tool_choice",
        "tools",
        "top_k",
        "top_p"
      ],
      "required_root_keys": [
        "max_tokens",
        "messages",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "anthropic-version",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "thinking_mode": "anthropic",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": false,
      "allow_cache_control_5m": true,
      "accept_store_field": false,
      "accept_stream_options": false,
      "forced_overrides": {
        "stream_options_include_usage_when_streaming": false
      },
      "upstream_max_body_bytes": 33554432
    },
    "anthropic-messages:minimax:minimax-m2": {
      "profile_id": "anthropic-messages:minimax:minimax-m2",
      "wire_endpoint": "anthropic-messages",
      "provider_slug": "minimax",
      "model_family": "minimax-m2",
      "allowed_root_keys": [
        "max_tokens",
        "messages",
        "model",
        "stop_sequences",
        "stream",
        "system",
        "temperature",
        "thinking",
        "tool_choice",
        "tools",
        "top_k",
        "top_p"
      ],
      "required_root_keys": [
        "max_tokens",
        "messages",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "anthropic-version",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "thinking_mode": "anthropic",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": false,
      "allow_cache_control_5m": true,
      "accept_store_field": false,
      "accept_stream_options": false,
      "forced_overrides": {
        "stream_options_include_usage_when_streaming": false
      },
      "upstream_max_body_bytes": 33554432
    },
    "openai-chat:deepseek:deepseek-r1": {
      "profile_id": "openai-chat:deepseek:deepseek-r1",
      "wire_endpoint": "openai-chat",
      "provider_slug": "deepseek",
      "model_family": "deepseek-r1",
      "allowed_root_keys": [
        "frequency_penalty",
        "logprobs",
        "max_completion_tokens",
        "max_tokens",
        "messages",
        "model",
        "n",
        "parallel_tool_calls",
        "presence_penalty",
        "response_format",
        "seed",
        "stop",
        "stream",
        "stream_options",
        "temperature",
        "thinking",
        "tool_choice",
        "tools",
        "top_logprobs",
        "top_p"
      ],
      "required_root_keys": [
        "messages",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "thinking_mode": "toggle",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": true,
      "allow_cache_control_5m": false,
      "accept_store_field": false,
      "accept_stream_options": true,
      "forced_overrides": {
        "stream_options_include_usage_when_streaming": true
      },
      "upstream_max_body_bytes": 33554432
    },
    "openai-chat:deepseek:deepseek-v3": {
      "profile_id": "openai-chat:deepseek:deepseek-v3",
      "wire_endpoint": "openai-chat",
      "provider_slug": "deepseek",
      "model_family": "deepseek-v3",
      "allowed_root_keys": [
        "frequency_penalty",
        "logprobs",
        "max_completion_tokens",
        "max_tokens",
        "messages",
        "model",
        "n",
        "parallel_tool_calls",
        "presence_penalty",
        "response_format",
        "seed",
        "stop",
        "stream",
        "stream_options",
        "temperature",
        "tool_choice",
        "tools",
        "top_logprobs",
        "top_p"
      ],
      "required_root_keys": [
        "messages",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "thinking_mode": "none",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": true,
      "allow_cache_control_5m": false,
      "accept_store_field": false,
      "accept_stream_options": true,
      "forced_overrides": {
        "stream_options_include_usage_when_streaming": true
      },
      "upstream_max_body_bytes": 33554432
    },
    "openai-chat:deepseek:deepseek-v4-flash": {
      "profile_id": "openai-chat:deepseek:deepseek-v4-flash",
      "wire_endpoint": "openai-chat",
      "provider_slug": "deepseek",
      "model_family": "deepseek-v4-flash",
      "allowed_root_keys": [
        "frequency_penalty",
        "logprobs",
        "max_completion_tokens",
        "max_tokens",
        "messages",
        "model",
        "n",
        "parallel_tool_calls",
        "presence_penalty",
        "response_format",
        "seed",
        "stop",
        "stream",
        "stream_options",
        "temperature",
        "thinking",
        "tool_choice",
        "tools",
        "top_logprobs",
        "top_p"
      ],
      "required_root_keys": [
        "messages",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "thinking_mode": "toggle",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": true,
      "allow_cache_control_5m": false,
      "accept_store_field": false,
      "accept_stream_options": true,
      "forced_overrides": {
        "stream_options_include_usage_when_streaming": true
      },
      "upstream_max_body_bytes": 33554432
    },
    "openai-chat:glm:glm-4.5": {
      "profile_id": "openai-chat:glm:glm-4.5",
      "wire_endpoint": "openai-chat",
      "provider_slug": "glm",
      "model_family": "glm-4.5",
      "allowed_root_keys": [
        "frequency_penalty",
        "logprobs",
        "max_completion_tokens",
        "max_tokens",
        "messages",
        "model",
        "n",
        "parallel_tool_calls",
        "presence_penalty",
        "response_format",
        "seed",
        "stop",
        "stream",
        "temperature",
        "thinking",
        "tool_choice",
        "tools",
        "top_logprobs",
        "top_p"
      ],
      "required_root_keys": [
        "messages",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "thinking_mode": "toggle",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": true,
      "allow_cache_control_5m": false,
      "accept_store_field": false,
      "accept_stream_options": false,
      "forced_overrides": {
        "stream_options_include_usage_when_streaming": false
      },
      "upstream_max_body_bytes": 33554432
    },
    "openai-chat:glm:glm-4.6": {
      "profile_id": "openai-chat:glm:glm-4.6",
      "wire_endpoint": "openai-chat",
      "provider_slug": "glm",
      "model_family": "glm-4.6",
      "allowed_root_keys": [
        "frequency_penalty",
        "logprobs",
        "max_completion_tokens",
        "max_tokens",
        "messages",
        "model",
        "n",
        "parallel_tool_calls",
        "presence_penalty",
        "response_format",
        "seed",
        "stop",
        "stream",
        "temperature",
        "thinking",
        "tool_choice",
        "tools",
        "top_logprobs",
        "top_p"
      ],
      "required_root_keys": [
        "messages",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "thinking_mode": "toggle",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": true,
      "allow_cache_control_5m": false,
      "accept_store_field": false,
      "accept_stream_options": false,
      "forced_overrides": {
        "stream_options_include_usage_when_streaming": false
      },
      "upstream_max_body_bytes": 33554432
    },
    "openai-chat:kimi:kimi-k2": {
      "profile_id": "openai-chat:kimi:kimi-k2",
      "wire_endpoint": "openai-chat",
      "provider_slug": "kimi",
      "model_family": "kimi-k2",
      "allowed_root_keys": [
        "frequency_penalty",
        "logprobs",
        "max_completion_tokens",
        "max_tokens",
        "messages",
        "model",
        "n",
        "parallel_tool_calls",
        "presence_penalty",
        "response_format",
        "seed",
        "stop",
        "stream",
        "stream_options",
        "temperature",
        "tool_choice",
        "tools",
        "top_logprobs",
        "top_p"
      ],
      "required_root_keys": [
        "messages",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "thinking_mode": "none",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": true,
      "allow_cache_control_5m": false,
      "accept_store_field": false,
      "accept_stream_options": true,
      "forced_overrides": {
        "stream_options_include_usage_when_streaming": true
      },
      "upstream_max_body_bytes": 33554432
    },
    "openai-chat:kimi:kimi-k2-thinking": {
      "profile_id": "openai-chat:kimi:kimi-k2-thinking",
      "wire_endpoint": "openai-chat",
      "provider_slug": "kimi",
      "model_family": "kimi-k2-thinking",
      "allowed_root_keys": [
        "frequency_penalty",
        "logprobs",
        "max_completion_tokens",
        "max_tokens",
        "messages",
        "model",
        "n",
        "parallel_tool_calls",
        "presence_penalty",
        "response_format",
        "seed",
        "stop",
        "stream",
        "stream_options",
        "temperature",
        "thinking",
        "tool_choice",
        "tools",
        "top_logprobs",
        "top_p"
      ],
      "required_root_keys": [
        "messages",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "thinking_mode": "toggle",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": true,
      "allow_cache_control_5m": false,
      "accept_store_field": false,
      "accept_stream_options": true,
      "forced_overrides": {
        "stream_options_include_usage_when_streaming": true
      },
      "upstream_max_body_bytes": 33554432
    },
    "openai-chat:minimax:minimax-m1": {
      "profile_id": "openai-chat:minimax:minimax-m1",
      "wire_endpoint": "openai-chat",
      "provider_slug": "minimax",
      "model_family": "minimax-m1",
      "allowed_root_keys": [
        "frequency_penalty",
        "logprobs",
        "max_completion_tokens",
        "max_tokens",
        "messages",
        "model",
        "n",
        "parallel_tool_calls",
        "presence_penalty",
        "reasoning_split",
        "response_format",
        "seed",
        "stop",
        "stream",
        "stream_options",
        "temperature",
        "tool_choice",
        "tools",
        "top_logprobs",
        "top_p"
      ],
      "required_root_keys": [
        "messages",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "thinking_mode": "none",
      "allow_reasoning_split": true,
      "allow_message_reasoning_content": true,
      "allow_cache_control_5m": false,
      "accept_store_field": false,
      "accept_stream_options": true,
      "forced_overrides": {
        "stream_options_include_usage_when_streaming": true
      },
      "upstream_max_body_bytes": 33554432
    },
    "openai-chat:minimax:minimax-m2": {
      "profile_id": "openai-chat:minimax:minimax-m2",
      "wire_endpoint": "openai-chat",
      "provider_slug": "minimax",
      "model_family": "minimax-m2",
      "allowed_root_keys": [
        "frequency_penalty",
        "logprobs",
        "max_completion_tokens",
        "max_tokens",
        "messages",
        "model",
        "n",
        "parallel_tool_calls",
        "presence_penalty",
        "reasoning_split",
        "response_format",
        "seed",
        "stop",
        "stream",
        "stream_options",
        "temperature",
        "tool_choice",
        "tools",
        "top_logprobs",
        "top_p"
      ],
      "required_root_keys": [
        "messages",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "thinking_mode": "none",
      "allow_reasoning_split": true,
      "allow_message_reasoning_content": true,
      "allow_cache_control_5m": false,
      "accept_store_field": false,
      "accept_stream_options": true,
      "forced_overrides": {
        "stream_options_include_usage_when_streaming": true
      },
      "upstream_max_body_bytes": 33554432
    },
    "openai-chat:openai:gpt-4.1": {
      "profile_id": "openai-chat:openai:gpt-4.1",
      "wire_endpoint": "openai-chat",
      "provider_slug": "openai",
      "model_family": "gpt-4.1",
      "allowed_root_keys": [
        "frequency_penalty",
        "logprobs",
        "max_completion_tokens",
        "max_tokens",
        "messages",
        "modalities",
        "model",
        "n",
        "parallel_tool_calls",
        "presence_penalty",
        "response_format",
        "seed",
        "stop",
        "store",
        "stream",
        "stream_options",
        "temperature",
        "tool_choice",
        "tools",
        "top_logprobs",
        "top_p"
      ],
      "required_root_keys": [
        "messages",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "thinking_mode": "none",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": false,
      "allow_cache_control_5m": false,
      "accept_store_field": true,
      "accept_stream_options": true,
      "forced_overrides": {
        "store": false,
        "stream_options_include_usage_when_streaming": true
      },
      "upstream_max_body_bytes": 52428800
    },
    "openai-chat:openai:gpt-4o": {
      "profile_id": "openai-chat:openai:gpt-4o",
      "wire_endpoint": "openai-chat",
      "provider_slug": "openai",
      "model_family": "gpt-4o",
      "allowed_root_keys": [
        "frequency_penalty",
        "logprobs",
        "max_completion_tokens",
        "max_tokens",
        "messages",
        "modalities",
        "model",
        "n",
        "parallel_tool_calls",
        "presence_penalty",
        "response_format",
        "seed",
        "stop",
        "store",
        "stream",
        "stream_options",
        "temperature",
        "tool_choice",
        "tools",
        "top_logprobs",
        "top_p"
      ],
      "required_root_keys": [
        "messages",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "thinking_mode": "none",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": false,
      "allow_cache_control_5m": false,
      "accept_store_field": true,
      "accept_stream_options": true,
      "forced_overrides": {
        "store": false,
        "stream_options_include_usage_when_streaming": true
      },
      "upstream_max_body_bytes": 52428800
    },
    "openai-chat:openai:gpt-5": {
      "profile_id": "openai-chat:openai:gpt-5",
      "wire_endpoint": "openai-chat",
      "provider_slug": "openai",
      "model_family": "gpt-5",
      "allowed_root_keys": [
        "frequency_penalty",
        "logprobs",
        "max_completion_tokens",
        "max_tokens",
        "messages",
        "modalities",
        "model",
        "n",
        "parallel_tool_calls",
        "presence_penalty",
        "reasoning_effort",
        "response_format",
        "seed",
        "stop",
        "store",
        "stream",
        "stream_options",
        "temperature",
        "tool_choice",
        "tools",
        "top_logprobs",
        "top_p"
      ],
      "required_root_keys": [
        "messages",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "allowed_reasoning_effort": [
        "none",
        "minimal",
        "low",
        "medium",
        "high"
      ],
      "thinking_mode": "none",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": false,
      "allow_cache_control_5m": false,
      "accept_store_field": true,
      "accept_stream_options": true,
      "forced_overrides": {
        "store": false,
        "stream_options_include_usage_when_streaming": true
      },
      "upstream_max_body_bytes": 52428800
    },
    "openai-chat:openai:o-series": {
      "profile_id": "openai-chat:openai:o-series",
      "wire_endpoint": "openai-chat",
      "provider_slug": "openai",
      "model_family": "o-series",
      "allowed_root_keys": [
        "frequency_penalty",
        "logprobs",
        "max_completion_tokens",
        "max_tokens",
        "messages",
        "modalities",
        "model",
        "n",
        "parallel_tool_calls",
        "presence_penalty",
        "reasoning_effort",
        "response_format",
        "seed",
        "stop",
        "store",
        "stream",
        "stream_options",
        "temperature",
        "tool_choice",
        "tools",
        "top_logprobs",
        "top_p"
      ],
      "required_root_keys": [
        "messages",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "allowed_reasoning_effort": [
        "low",
        "medium",
        "high"
      ],
      "thinking_mode": "none",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": false,
      "allow_cache_control_5m": false,
      "accept_store_field": true,
      "accept_stream_options": true,
      "forced_overrides": {
        "store": false,
        "stream_options_include_usage_when_streaming": true
      },
      "upstream_max_body_bytes": 52428800
    },
    "openai-responses:openai:gpt-4.1": {
      "profile_id": "openai-responses:openai:gpt-4.1",
      "wire_endpoint": "openai-responses",
      "provider_slug": "openai",
      "model_family": "gpt-4.1",
      "allowed_root_keys": [
        "input",
        "instructions",
        "max_output_tokens",
        "model",
        "parallel_tool_calls",
        "store",
        "stream",
        "stream_options",
        "temperature",
        "text",
        "tool_choice",
        "tools",
        "top_p",
        "truncation"
      ],
      "required_root_keys": [
        "input",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "thinking_mode": "none",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": false,
      "allow_cache_control_5m": false,
      "accept_store_field": true,
      "accept_stream_options": true,
      "forced_overrides": {
        "store": false,
        "stream_options_include_usage_when_streaming": false
      },
      "upstream_max_body_bytes": 52428800
    },
    "openai-responses:openai:gpt-4o": {
      "profile_id": "openai-responses:openai:gpt-4o",
      "wire_endpoint": "openai-responses",
      "provider_slug": "openai",
      "model_family": "gpt-4o",
      "allowed_root_keys": [
        "input",
        "instructions",
        "max_output_tokens",
        "model",
        "parallel_tool_calls",
        "store",
        "stream",
        "stream_options",
        "temperature",
        "text",
        "tool_choice",
        "tools",
        "top_p",
        "truncation"
      ],
      "required_root_keys": [
        "input",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "thinking_mode": "none",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": false,
      "allow_cache_control_5m": false,
      "accept_store_field": true,
      "accept_stream_options": true,
      "forced_overrides": {
        "store": false,
        "stream_options_include_usage_when_streaming": false
      },
      "upstream_max_body_bytes": 52428800
    },
    "openai-responses:openai:gpt-5": {
      "profile_id": "openai-responses:openai:gpt-5",
      "wire_endpoint": "openai-responses",
      "provider_slug": "openai",
      "model_family": "gpt-5",
      "allowed_root_keys": [
        "input",
        "instructions",
        "max_output_tokens",
        "model",
        "parallel_tool_calls",
        "reasoning",
        "store",
        "stream",
        "stream_options",
        "temperature",
        "text",
        "tool_choice",
        "tools",
        "top_p",
        "truncation"
      ],
      "required_root_keys": [
        "input",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "allowed_reasoning_effort": [
        "none",
        "minimal",
        "low",
        "medium",
        "high"
      ],
      "thinking_mode": "none",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": false,
      "allow_cache_control_5m": false,
      "accept_store_field": true,
      "accept_stream_options": true,
      "forced_overrides": {
        "store": false,
        "stream_options_include_usage_when_streaming": false
      },
      "upstream_max_body_bytes": 52428800
    },
    "openai-responses:openai:o-series": {
      "profile_id": "openai-responses:openai:o-series",
      "wire_endpoint": "openai-responses",
      "provider_slug": "openai",
      "model_family": "o-series",
      "allowed_root_keys": [
        "input",
        "instructions",
        "max_output_tokens",
        "model",
        "parallel_tool_calls",
        "reasoning",
        "store",
        "stream",
        "stream_options",
        "temperature",
        "text",
        "tool_choice",
        "tools",
        "top_p",
        "truncation"
      ],
      "required_root_keys": [
        "input",
        "model"
      ],
      "allowed_headers": [
        "content-type",
        "x-lotok-route"
      ],
      "allowed_anthropic_betas": [],
      "allowed_reasoning_effort": [
        "low",
        "medium",
        "high"
      ],
      "thinking_mode": "none",
      "allow_reasoning_split": false,
      "allow_message_reasoning_content": false,
      "allow_cache_control_5m": false,
      "accept_store_field": true,
      "accept_stream_options": true,
      "forced_overrides": {
        "store": false,
        "stream_options_include_usage_when_streaming": false
      },
      "upstream_max_body_bytes": 52428800
    }
  }
} as const;
