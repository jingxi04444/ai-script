"""Provider 配置读取（与 Spring 共用同一个 MySQL 库）。

- 直接读 sys_api_provider_config；
- api_key_encrypted 用与 Java SecretCipherService 相同的算法解密：
  ENC(base64(iv[12] || ciphertext+tag))，key = SHA-256(cipherKey)，AES/GCM/NoPadding。
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
from dataclasses import dataclass

import pymysql
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

DEFAULT_CIPHER_KEY = "change-me-provider-secret-cipher-key"


@dataclass
class ProviderConfig:
    id: int
    provider_type: str
    provider_name: str
    platform: str | None
    endpoint_url: str | None
    model_name: str | None
    timeout_ms: int
    config_json: dict
    api_key: str | None


def _db():
    return pymysql.connect(
        host=os.getenv("MYSQL_HOST", "127.0.0.1"),
        port=int(os.getenv("MYSQL_PORT", "3306")),
        user=os.getenv("MYSQL_USER", "javacui"),
        password=os.getenv("MYSQL_PASSWORD", "123456"),
        database=os.getenv("MYSQL_DATABASE", "ai_script"),
        charset="utf8mb4",
        cursorclass=pymysql.cursors.DictCursor,
    )


def _decrypt(value: str | None) -> str | None:
    if not value:
        return value
    if not (value.startswith("ENC(") and value.endswith(")")):
        return value
    key_text = os.getenv("APP_SECRET_CIPHER_KEY", DEFAULT_CIPHER_KEY)
    key = hashlib.sha256(key_text.encode("utf-8")).digest()
    raw = base64.b64decode(value[4:-1])
    iv, payload = raw[:12], raw[12:]
    return AESGCM(key).decrypt(iv, payload, None).decode("utf-8")


def resolve(provider_type: str, model: str | None = None) -> ProviderConfig | None:
    """按类型（可选模型）取启用的 Provider，model 为空时取该类型第一条。"""
    sql = (
        "SELECT * FROM sys_api_provider_config "
        "WHERE deleted = 0 AND status = 1 AND provider_type = %s"
    )
    params: list = [provider_type]
    if model:
        sql += " AND (model_name = %s OR config_json LIKE %s)"
        params.extend([model, f"%{model}%"])
    sql += " ORDER BY id LIMIT 1"
    with _db() as conn:
        with conn.cursor() as cursor:
            cursor.execute(sql, params)
            row = cursor.fetchone()
    if not row:
        return None
    config = row.get("config_json")
    if isinstance(config, str):
        try:
            config = json.loads(config)
        except json.JSONDecodeError:
            config = {}
    return ProviderConfig(
        id=row["id"],
        provider_type=row["provider_type"],
        provider_name=row.get("provider_name") or "",
        platform=row.get("platform"),
        endpoint_url=row.get("endpoint_url"),
        model_name=row.get("model_name"),
        timeout_ms=row.get("timeout_ms") or 30000,
        config_json=config or {},
        api_key=_decrypt(row.get("api_key_encrypted")),
    )
