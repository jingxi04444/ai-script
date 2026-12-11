"""LLM 直连：读取共享库里的 Provider 配置，调用 OpenAI 兼容接口。"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import requests

from app.providers.provider_config import resolve


@dataclass
class LlmResult:
    content: str
    model: str
    raw: dict[str, Any]


def _normalize_endpoint(endpoint: str | None) -> str:
    url = (endpoint or "").strip().rstrip("/")
    if not url:
        raise RuntimeError("Provider 未配置接口地址")
    if url.endswith("/chat/completions"):
        return url
    for suffix in ("/v1", "/v2", "/v3", "/v4"):
        if url.endswith(suffix):
            return f"{url}/chat/completions"
    if url.endswith("/chat/completion"):
        return f"{url}s"
    return f"{url}/chat/completions"


def chat(system_prompt: str, user_prompt: str, model: str | None = None, timeout: int | None = None) -> LlmResult:
    provider = resolve("llm", model)
    if provider is None:
        raise RuntimeError("未配置可用的 LLM Provider")

    payload: dict[str, Any] = {
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        "temperature": provider.config_json.get("temperature", 0.7),
    }
    resolved_model = model or provider.model_name or provider.config_json.get("model")
    if resolved_model:
        payload["model"] = resolved_model

    response = requests.post(
        _normalize_endpoint(provider.endpoint_url),
        json=payload,
        headers={
            "Authorization": f"Bearer {provider.api_key}",
            "Content-Type": "application/json",
        },
        timeout=timeout or max(30, (provider.timeout_ms or 30000) / 1000),
    )
    if response.status_code >= 400:
        raise RuntimeError(f"LLM 调用失败：HTTP {response.status_code} {response.text[:200]}")

    body = response.json()
    choices = body.get("choices") or []
    if not choices:
        raise RuntimeError(f"LLM 返回缺少 choices：{str(body)[:200]}")
    message = choices[0].get("message") or {}
    return LlmResult(
        content=str(message.get("content") or ""),
        model=str(body.get("model") or resolved_model or ""),
        raw=body,
    )
