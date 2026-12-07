from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status

from ..config import Settings, get_settings
from ..families import FAMILIES, Sensitivity
from ..security import SENSITIVITY_ROLES, User, current_user
from ..storage import LocalStorage, get_storage, verify_token
from .schemas import FamilyOut, Me

router = APIRouter(prefix="/v1", tags=["misc"])
UserDep = Annotated[User, Depends(current_user)]


@router.get("/me", response_model=Me)
def me(user: UserDep):
    return Me(id=user.id, name=user.name, roles=sorted(user.roles))


@router.get("/families", response_model=list[FamilyOut])
def families(user: UserDep):
    out = []
    for f in FAMILIES.values():
        accessible = user.has(*SENSITIVITY_ROLES.get(f.sensitivity, set())) or f.sensitivity != Sensitivity.HIGHLY_SENSITIVE
        out.append(FamilyOut(id=f.family, label=f.label, sensitivity=f.sensitivity, phase=f.phase,
                             real_extraction=f.real_extraction, accessible=accessible,
                             document_types=list(f.document_types), targets={t.value: v for t, v in f.targets.items()}))
    return out


# Local storage only: signed upload/download URLs (Azure uses SAS URLs on Blob Storage instead).
@router.put("/_blobs/{token}", include_in_schema=False, status_code=201)
async def put_blob(token: str, request: Request, settings: Settings = Depends(get_settings)):
    storage = get_storage()
    if not isinstance(storage, LocalStorage):
        raise HTTPException(status.HTTP_404_NOT_FOUND)
    try:
        claims = verify_token(token, settings.signing_secret)
    except ValueError as exc:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "URL expirée ou invalide") from exc
    if claims.get("op") != "w":
        raise HTTPException(status.HTTP_403_FORBIDDEN)
    data = await request.body()
    if len(data) > settings.max_upload_mb * 1024 * 1024:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "Fichier trop volumineux")
    storage.write(claims["k"], data, claims.get("ct") or "application/octet-stream")
    return Response(status_code=201)


@router.get("/_blobs/{token}", include_in_schema=False)
def get_blob(token: str, settings: Settings = Depends(get_settings)):
    storage = get_storage()
    try:
        claims = verify_token(token, settings.signing_secret)
    except ValueError as exc:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "URL expirée ou invalide") from exc
    if not isinstance(storage, LocalStorage) or claims.get("op") != "r":
        raise HTTPException(status.HTTP_403_FORBIDDEN)
    key = claims["k"]
    media = "application/pdf" if key.endswith(".pdf") else "image/jpeg"
    return Response(storage.read(key), media_type=media, headers={"Cache-Control": "private, max-age=300"})
