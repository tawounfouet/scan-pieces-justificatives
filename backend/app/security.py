"""Authentication (Entra ID or demo tokens) and document-level access control.

Access is always decided on the server from the document's sensitivity, never by the app.
"""

from dataclasses import dataclass, field
from functools import lru_cache
from urllib.parse import unquote

import jwt
from fastapi import Depends, HTTPException, Request, status

from .config import Settings, get_settings
from .families import Role, Sensitivity
from .models import Document

# Which roles see documents of each sensitivity level (besides the depositor and Admin).
SENSITIVITY_ROLES: dict[str, set[str]] = {
    Sensitivity.INTERNAL: {Role.REVIEWER, Role.TREASURY, Role.TECH},
    Sensitivity.PERSONAL: {Role.REVIEWER},
    Sensitivity.CONFIDENTIAL: {Role.REVIEWER, Role.TREASURY},
    Sensitivity.RESTRICTED: {Role.LEGAL},
    Sensitivity.HIGHLY_SENSITIVE: {Role.HR},
}


@dataclass
class User:
    id: str
    name: str
    roles: set[str] = field(default_factory=set)
    entity: str = "default"

    def has(self, *roles: str) -> bool:
        return Role.ADMIN in self.roles or any(r in self.roles for r in roles)


def can_view(user: User, doc: Document) -> bool:
    if doc.owner_id == user.id and doc.sensitivity != Sensitivity.HIGHLY_SENSITIVE:
        return True
    if Role.ADMIN in user.roles:
        return True
    if doc.entity != user.entity and doc.entity != "default":
        return False
    return bool(SENSITIVITY_ROLES.get(doc.sensitivity, set()) & user.roles)


def can_edit(user: User, doc: Document) -> bool:
    if doc.sensitivity == Sensitivity.HIGHLY_SENSITIVE:
        return user.has(Role.HR)
    return doc.owner_id == user.id or user.has(Role.REVIEWER, Role.LEGAL, Role.TREASURY)


@lru_cache
def _jwks_client(tenant_id: str) -> jwt.PyJWKClient:
    return jwt.PyJWKClient(f"https://login.microsoftonline.com/{tenant_id}/discovery/v2.0/keys")


def _user_from_entra(token: str, settings: Settings) -> User:
    try:
        key = _jwks_client(settings.entra_tenant_id).get_signing_key_from_jwt(token)
        claims = jwt.decode(
            token,
            key.key,
            algorithms=["RS256"],
            audience=settings.entra_audience,
            issuer=f"https://login.microsoftonline.com/{settings.entra_tenant_id}/v2.0",
        )
    except jwt.PyJWTError as exc:  # expired, bad signature, wrong audience…
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Jeton invalide") from exc
    return User(
        id=claims["oid"],
        name=claims.get("name", ""),
        roles=set(claims.get("roles", [])) | {Role.SCANNER},
        entity=claims.get("extension_entity", "default"),
    )


def _user_from_dev_token(token: str) -> User:
    # Demo token: "dev:<user-id>:<Role,Role>:<Display name>", e.g. "dev:thomas:Reviewer,Tech:Thomas".
    # The name is percent-encoded by the apps: HTTP headers only carry ASCII reliably.
    parts = [unquote(p) for p in token.split(":")]
    if len(parts) < 2 or parts[0] != "dev":
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Jeton de démo invalide")
    roles = {r for r in (parts[2].split(",") if len(parts) > 2 and parts[2] else []) if r}
    return User(id=parts[1], name=parts[3] if len(parts) > 3 else parts[1], roles=roles | {Role.SCANNER})


def current_user(request: Request, settings: Settings = Depends(get_settings)) -> User:
    header = request.headers.get("authorization", "")
    if not header.lower().startswith("bearer "):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Authentification requise")
    token = header[7:].strip()
    if settings.auth_mode == "entra":
        return _user_from_entra(token, settings)
    return _user_from_dev_token(token)
