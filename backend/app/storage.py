"""Blob storage: local files with HMAC-signed URLs, or Azure Blob Storage with SAS URLs.

The app always uploads straight to storage with a short-lived URL: files never transit
through the API process.
"""

import base64
import hashlib
import hmac
import json
import time
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from pathlib import Path
from typing import Protocol

from .config import Settings, get_settings


@dataclass
class SignedUrl:
    url: str
    method: str
    headers: dict[str, str]
    expires_at: datetime


class Storage(Protocol):
    def upload_url(self, key: str, content_type: str) -> SignedUrl: ...
    def download_url(self, key: str) -> str: ...
    def read(self, key: str) -> bytes: ...
    def write(self, key: str, data: bytes, content_type: str) -> None: ...
    def exists(self, key: str) -> bool: ...


def sign_token(payload: dict, secret: str) -> str:
    raw = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode()).decode().rstrip("=")
    sig = hmac.new(secret.encode(), raw.encode(), hashlib.sha256).hexdigest()
    return f"{raw}.{sig}"


def verify_token(token: str, secret: str) -> dict:
    try:
        raw, sig = token.rsplit(".", 1)
    except ValueError as exc:
        raise ValueError("bad token") from exc
    expected = hmac.new(secret.encode(), raw.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected):
        raise ValueError("bad signature")
    payload = json.loads(base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)))
    if payload.get("exp", 0) < time.time():
        raise ValueError("expired")
    return payload


class LocalStorage:
    def __init__(self, settings: Settings):
        self.root = Path(settings.local_storage_dir)
        self.root.mkdir(parents=True, exist_ok=True)
        self.settings = settings

    def _path(self, key: str) -> Path:
        path = (self.root / key).resolve()
        if not str(path).startswith(str(self.root.resolve())):
            raise ValueError("invalid key")
        return path

    def _signed(self, key: str, op: str, content_type: str | None = None) -> tuple[str, datetime]:
        exp = time.time() + self.settings.upload_url_ttl_seconds
        token = sign_token({"k": key, "op": op, "ct": content_type, "exp": exp}, self.settings.signing_secret)
        return f"{self.settings.public_base_url}/v1/_blobs/{token}", datetime.fromtimestamp(exp, UTC)

    def upload_url(self, key: str, content_type: str) -> SignedUrl:
        url, exp = self._signed(key, "w", content_type)
        return SignedUrl(url=url, method="PUT", headers={"Content-Type": content_type}, expires_at=exp)

    def download_url(self, key: str) -> str:
        return self._signed(key, "r")[0]

    def read(self, key: str) -> bytes:
        return self._path(key).read_bytes()

    def write(self, key: str, data: bytes, content_type: str) -> None:
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    def exists(self, key: str) -> bool:
        return self._path(key).exists()


class AzureBlobStorage:
    """Uses the managed identity (DefaultAzureCredential) and user-delegation SAS: no account key."""

    def __init__(self, settings: Settings):
        from azure.identity import DefaultAzureCredential
        from azure.storage.blob import BlobServiceClient

        self.settings = settings
        self.service = BlobServiceClient(settings.azure_storage_account_url, credential=DefaultAzureCredential())
        self.container = self.service.get_container_client(settings.azure_storage_container)
        self._delegation_key = None
        self._delegation_expiry = datetime.min.replace(tzinfo=UTC)

    def _key(self):
        now = datetime.now(UTC)
        if self._delegation_key is None or self._delegation_expiry - now < timedelta(minutes=30):
            self._delegation_expiry = now + timedelta(hours=6)
            self._delegation_key = self.service.get_user_delegation_key(now - timedelta(minutes=5), self._delegation_expiry)
        return self._delegation_key

    def _sas(self, key: str, permission: str) -> tuple[str, datetime]:
        from azure.storage.blob import BlobSasPermissions, generate_blob_sas

        exp = datetime.now(UTC) + timedelta(seconds=self.settings.upload_url_ttl_seconds)
        sas = generate_blob_sas(
            account_name=self.service.account_name,
            container_name=self.settings.azure_storage_container,
            blob_name=key,
            user_delegation_key=self._key(),
            permission=BlobSasPermissions.from_string(permission),
            expiry=exp,
        )
        return f"{self.container.url}/{key}?{sas}", exp

    def upload_url(self, key: str, content_type: str) -> SignedUrl:
        url, exp = self._sas(key, "cw")
        return SignedUrl(url=url, method="PUT", headers={"x-ms-blob-type": "BlockBlob", "Content-Type": content_type}, expires_at=exp)

    def download_url(self, key: str) -> str:
        return self._sas(key, "r")[0]

    def read(self, key: str) -> bytes:
        return self.container.download_blob(key).readall()

    def write(self, key: str, data: bytes, content_type: str) -> None:
        from azure.storage.blob import ContentSettings

        self.container.upload_blob(key, data, overwrite=True, content_settings=ContentSettings(content_type=content_type))

    def exists(self, key: str) -> bool:
        return self.container.get_blob_client(key).exists()


@lru_cache
def get_storage() -> Storage:
    settings = get_settings()
    return AzureBlobStorage(settings) if settings.storage_backend == "azure" else LocalStorage(settings)
