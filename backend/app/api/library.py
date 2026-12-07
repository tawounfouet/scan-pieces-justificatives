"""Document centre: virtual folders computed from document metadata.

A folder is a view, never a storage location: a document shows up in every folder that
concerns it (domain, third party, period) without being copied. Every list is filtered by
the caller's rights; folders the caller cannot see are not shown at all.

MVP note: grouping is done in Python over the documents the user can see. At volume,
push the same groupings down to SQL (GROUP BY family, party, month) behind these endpoints.
"""

from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_session
from ..families import FAMILIES, Family, family_def
from ..models import Document, DocumentParty, Party
from ..security import SENSITIVITY_ROLES, User, can_view, current_user
from .documents import summarize
from .schemas import DocumentSummary

router = APIRouter(prefix="/v1", tags=["library"])
SessionDep = Annotated[Session, Depends(get_session)]
UserDep = Annotated[User, Depends(current_user)]

Axis = Literal["domain", "party", "period"]
PARTY_GROUPS = {
    "contracts": ("Contrat et avenants", {"contract"}),
    "legal": ("Kbis et attestations", {"legal", "admin"}),
    "invoices": ("Factures", {"purchase", "sale"}),
    "expenses": ("Notes de frais", {"expense"}),
    "payments": ("Paiements", {"bank"}),
}
FULL_MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre",
               "novembre", "décembre"]


class Crumb(BaseModel):
    id: str
    label: str


class Folder(BaseModel):
    id: str
    label: str
    count: int
    meta: str | None = None


class FolderView(BaseModel):
    axis: Axis
    path: list[Crumb]
    folders: list[Folder]
    documents: list[DocumentSummary]
    total: int
    hidden: list[str]  # folders hidden by the caller's rights (labels only)


class SmartFolder(BaseModel):
    id: str
    label: str
    count: int


class PartyOut(BaseModel):
    id: str
    kind: str
    name: str
    identifier: str
    count: int


@dataclass
class Item:
    doc: Document
    parties: list[Party]
    when: date


def _when(doc: Document) -> date:
    value = ((doc.result or {}).get("document_date") or {}).get("value")
    try:
        return date.fromisoformat(value) if value else doc.created_at.date()
    except ValueError:
        return doc.created_at.date()


def visible_items(session: Session, user: User) -> list[Item]:
    docs = [d for d in session.scalars(select(Document).where(Document.deleted_at.is_(None), Document.status != "draft")).all()
            if can_view(user, d)]
    ids = [d.id for d in docs]
    by_doc: dict[str, list[Party]] = defaultdict(list)
    if ids:
        rows = session.execute(
            select(DocumentParty.document_id, Party).join(Party, Party.id == DocumentParty.party_id)
            .where(DocumentParty.document_id.in_(ids))
        ).all()
        for doc_id, party in rows:
            if party.kind != "employee":  # never expose employees as folders
                by_doc[doc_id].append(party)
    return [Item(d, by_doc.get(d.id, []), _when(d)) for d in docs]


def _hidden_families(user: User) -> list[str]:
    return [f.label for f in FAMILIES.values()
            if f.family != Family.OTHER and not user.has(*SENSITIVITY_ROLES.get(f.sensitivity, set()))
            and f.sensitivity == "highly_sensitive"]


def _month_label(key: str) -> str:
    y, m = key.split("-")
    return f"{FULL_MONTHS[int(m) - 1].capitalize()} {y}"


def _docs(items: list[Item], limit: int = 100) -> list[DocumentSummary]:
    items = sorted(items, key=lambda i: (i.when, i.doc.created_at), reverse=True)
    return [summarize(i.doc) for i in items[:limit]]


def _party_name(items: list[Item], party_id: str) -> str:
    for i in items:
        for p in i.parties:
            if p.id == party_id:
                return p.name
    raise HTTPException(status.HTTP_404_NOT_FOUND, "Dossier introuvable")


def _payments_for(items: list[Item], party: str) -> list[Item]:
    needle = party.upper().split(" SAS")[0].split(" SARL")[0][:14]
    out = []
    for i in items:
        if i.doc.family != "bank":
            continue
        ops = ((i.doc.result or {}).get("payload") or {}).get("operations", [])
        if any(needle and needle in (op.get("label") or "").upper() for op in ops):
            out.append(i)
    return out


@router.get("/folders", response_model=FolderView)
def folders(session: SessionDep, user: UserDep, axis: Axis = "domain", path: Annotated[list[str], Query()] = ()):
    items = visible_items(session, user)
    path = [p for p in path if p]
    crumbs: list[Crumb] = []
    sub: list[Folder] = []
    selected = items

    if axis == "domain":
        if not path:
            counts = Counter(i.doc.family for i in items if i.doc.family)
            sub = [Folder(id=f.family, label=f.label, count=counts[f.family]) for f in FAMILIES.values() if counts[f.family]]
            selected = []
        else:
            family = path[0]
            if family not in FAMILIES:
                raise HTTPException(status.HTTP_404_NOT_FOUND, "Dossier introuvable")
            crumbs.append(Crumb(id=family, label=family_def(family).label))
            selected = [i for i in items if i.doc.family == family]
            if len(path) == 1:
                counts = Counter(p.id for i in selected for p in i.parties)
                names = {p.id: p.name for i in selected for p in i.parties}
                sub = [Folder(id=pid, label=names[pid], count=n) for pid, n in counts.most_common(24)]
            if len(path) >= 2:
                crumbs.append(Crumb(id=path[1], label=_party_name(selected, path[1])))
                selected = [i for i in selected if any(p.id == path[1] for p in i.parties)]
                if len(path) == 2:
                    years = Counter(i.when.year for i in selected)
                    sub = [Folder(id=str(y), label=str(y), count=n) for y, n in sorted(years.items(), reverse=True)]
            if len(path) >= 3:
                crumbs.append(Crumb(id=path[2], label=path[2]))
                selected = [i for i in selected if str(i.when.year) == path[2]]

    elif axis == "party":
        if not path:
            counts = Counter(p.id for i in items for p in i.parties)
            names = {p.id: p.name for i in items for p in i.parties}
            sub = [Folder(id=pid, label=names[pid], count=n) for pid, n in counts.most_common(50)]
            selected = []
        else:
            name = _party_name(items, path[0])
            crumbs.append(Crumb(id=path[0], label=name))
            own = [i for i in items if any(p.id == path[0] for p in i.parties)]
            groups = {key: [i for i in own if i.doc.family in fams] for key, (_, fams) in PARTY_GROUPS.items()}
            groups["payments"] = _payments_for(items, name)
            if len(path) == 1:
                sub = [Folder(id=key, label=PARTY_GROUPS[key][0], count=len(g)) for key, g in groups.items() if g]
                selected = own + [i for i in groups["payments"] if i not in own]
            else:
                if path[1] not in groups:
                    raise HTTPException(status.HTTP_404_NOT_FOUND, "Dossier introuvable")
                crumbs.append(Crumb(id=path[1], label=PARTY_GROUPS[path[1]][0]))
                selected = groups[path[1]]

    else:  # period
        key = lambda i: f"{i.when.year}-{i.when.month:02d}"  # noqa: E731
        if not path:
            counts = Counter(key(i) for i in items)
            sub = [Folder(id=k, label=_month_label(k), count=n) for k, n in sorted(counts.items(), reverse=True)]
            selected = []
        else:
            crumbs.append(Crumb(id=path[0], label=_month_label(path[0])))
            selected = [i for i in items if key(i) == path[0]]
            if len(path) == 1:
                counts = Counter(i.doc.family for i in selected if i.doc.family)
                sub = [Folder(id=f, label=family_def(f).label, count=n) for f, n in counts.most_common()]
            else:
                crumbs.append(Crumb(id=path[1], label=family_def(path[1]).label))
                selected = [i for i in selected if i.doc.family == path[1]]

    # Locked family folders are shown once, beside the other families at the root of the domain axis.
    hidden = _hidden_families(user) if axis == "domain" and not path else []
    return FolderView(axis=axis, path=crumbs, folders=sub, documents=_docs(selected), total=len(selected), hidden=hidden)


# ---------- Smart folders ----------

def _end_date(doc: Document) -> date | None:
    payload = (doc.result or {}).get("payload") or {}
    value = (payload.get("end_date") or {}).get("value")
    if not value and doc.document_type == "vigilance_certificate":
        start = _when(doc)
        return start + timedelta(days=182)  # an URSSAF vigilance certificate is valid six months
    try:
        return date.fromisoformat(value) if value else None
    except ValueError:
        return None


def _smart(items: list[Item], today: date) -> dict[str, tuple[str, list[Item]]]:
    horizon = today + timedelta(days=60)
    return {
        "to_validate": ("À valider", [i for i in items if i.doc.status == "needs_review"]),
        "expiring": ("Attestations qui expirent", [
            i for i in items if i.doc.family in ("admin", "legal") and (e := _end_date(i.doc)) and today <= e <= horizon]),
        "notice_soon": ("Contrats à préavis proche", [
            i for i in items if i.doc.family == "contract" and (e := _end_date(i.doc))
            and today <= e - timedelta(days=90) <= horizon]),
        "duplicates": ("Doublons écartés", [i for i in items if i.doc.status == "duplicate"]),
    }


@router.get("/smart-folders", response_model=list[SmartFolder])
def smart_folders(session: SessionDep, user: UserDep):
    groups = _smart(visible_items(session, user), date.today())
    return [SmartFolder(id=k, label=label, count=len(v)) for k, (label, v) in groups.items()]


@router.get("/smart-folders/{folder_id}", response_model=FolderView)
def smart_folder(folder_id: str, session: SessionDep, user: UserDep):
    groups = _smart(visible_items(session, user), date.today())
    if folder_id not in groups:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Dossier introuvable")
    label, selected = groups[folder_id]
    return FolderView(axis="domain", path=[Crumb(id=folder_id, label=label)], folders=[], documents=_docs(selected),
                      total=len(selected), hidden=[])


@router.get("/parties", response_model=list[PartyOut])
def parties(session: SessionDep, user: UserDep, q: str | None = None):
    counts: Counter = Counter()
    seen: dict[str, Party] = {}
    for i in visible_items(session, user):
        for p in i.parties:
            counts[p.id] += 1
            seen[p.id] = p
    out = [PartyOut(id=p.id, kind=p.kind, name=p.name, identifier=p.identifier, count=counts[p.id]) for p in seen.values()]
    if q:
        out = [p for p in out if q.lower() in f"{p.name} {p.identifier}".lower()]
    return sorted(out, key=lambda p: -p.count)

