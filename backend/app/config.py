"""Application settings, read from environment variables (prefix-free, 12-factor).

Every Azure integration is optional: with the defaults the whole stack runs locally
(SQLite or PostgreSQL, local file storage, a database-backed job queue, a mock
extractor and no LLM). Switch each piece to Azure independently.
"""

from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_env: Literal["dev", "test", "prod"] = "dev"
    public_base_url: str = "http://localhost:8000"
    cors_origins: str = "*"

    # Database: SQLite for quick local runs and tests, PostgreSQL in docker-compose and Azure.
    database_url: str = "sqlite:///./data/app.db"

    # Authentication: "dev" accepts demo tokens, "entra" validates Microsoft Entra ID JWTs.
    auth_mode: Literal["dev", "entra"] = "dev"
    entra_tenant_id: str = ""
    entra_audience: str = ""  # e.g. api://<app-id>

    # Storage: "local" writes under local_storage_dir and serves HMAC-signed URLs.
    storage_backend: Literal["local", "azure"] = "local"
    local_storage_dir: str = "./data/blobs"
    signing_secret: str = "change-me-in-prod"
    azure_storage_account_url: str = ""  # https://<account>.blob.core.windows.net
    azure_storage_container: str = "documents"
    upload_url_ttl_seconds: int = 600

    # Job queue: "db" polls a jobs table (no extra service), "servicebus" uses Azure Service Bus.
    queue_backend: Literal["db", "servicebus"] = "db"
    servicebus_namespace: str = ""  # <ns>.servicebus.windows.net
    servicebus_queue: str = "documents-to-process"
    # Run the pipeline inside the API process right after submit (dev and tests only).
    inline_worker: bool = False

    # Extraction: "mock" returns realistic demo data, "azure" calls Document Intelligence.
    extractor: Literal["mock", "azure"] = "mock"
    docintel_endpoint: str = ""
    content_understanding_endpoint: str = ""

    # LLM normalisation: "none" uses deterministic rules only.
    llm: Literal["none", "azure_openai"] = "none"
    azure_openai_endpoint: str = ""
    azure_openai_deployment: str = ""
    azure_openai_api_version: str = "2024-10-21"

    # Outgoing events: "local" simulates the connectors, "eventgrid" publishes CloudEvents.
    events_backend: Literal["local", "eventgrid"] = "local"
    eventgrid_endpoint: str = ""

    # Business rules
    company_siren: str = "000000000"  # the company's own SIREN, used to tell sales from purchases
    confidence_threshold: float = 0.80
    amount_tolerance: float = 0.02
    max_upload_mb: int = 25


@lru_cache
def get_settings() -> Settings:
    return Settings()
