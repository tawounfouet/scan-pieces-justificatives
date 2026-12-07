"""Ingest once, distribute everywhere.

Each change publishes ONE CloudEvent. Every target (ERP, HRIS, DMS, legal tool, data
platform) subscribes with a filter on the family; adding a tool means adding a
subscription and an adapter, never touching the pipeline.

- EVENTS_BACKEND=eventgrid: events go to an Event Grid topic; each connector confirms
  delivery with POST /v1/documents/{id}/deliveries/{target}.
- EVENTS_BACKEND=local: connectors are simulated in-process so the app can show a
  complete journey without any external system.
"""

import logging
import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..families import FAMILIES, Family, Target
from ..models import AuditEvent, Delivery, Document

log = logging.getLogger(__name__)


def targets_for(family: str) -> list[Target]:
    return list(FAMILIES[Family(family)].targets.keys())


def cloud_event(doc: Document, event_type: str) -> dict:
    return {
        "specversion": "1.0",
        "id": str(uuid.uuid4()),
        "source": "/scan-pieces/documents",
        "type": f"com.scanpieces.document.{event_type}",
        "subject": f"documents/{doc.id}",
        "time": datetime.now(UTC).isoformat(),
        "datacontenttype": "application/json",
        # No document content in the event: consumers fetch it with their own access rights.
        "data": {"document_id": doc.id, "version": doc.version, "family": doc.family,
                 "status": doc.status, "sensitivity": doc.sensitivity, "entity": doc.entity},
    }


def _upsert(session: Session, doc: Document, target: str, **values) -> Delivery:
    delivery = session.scalars(select(Delivery).where(Delivery.document_id == doc.id, Delivery.target == target)).first()
    if delivery is None:
        delivery = Delivery(document_id=doc.id, target=target)
        session.add(delivery)
    for key, value in values.items():
        setattr(delivery, key, value)
    delivery.version = doc.version
    return delivery


def _simulate(session: Session, doc: Document) -> None:
    year = datetime.now(UTC).year
    short = doc.id[-6:].upper()
    for target in targets_for(doc.family):
        if target == Target.ERP:
            _upsert(session, doc, target, status="delivered", external_ref=f"{year}-{short}", detail=f"Écriture {year}-{short}")
        elif target == Target.DMS:
            _upsert(session, doc, target, status="delivered", external_ref=f"GED-{short}",
                    detail=f"Original scellé · empreinte {(doc.sha256 or '')[:4]}…")
        elif target == Target.LEGAL_TOOL:
            _upsert(session, doc, target, status="linked", external_ref=None,
                    detail="Prêt à lier au contrat du tiers")
        elif target == Target.HRIS:
            _upsert(session, doc, target, status="delivered", external_ref=f"SIRH-{short}", detail="Bulletin et données de paie")
        elif target == Target.DATA_PLATFORM:
            _upsert(session, doc, target, status="delivered", external_ref="canonical_documents",
                    detail="Tables canoniques à jour")


def publish(session: Session, doc: Document, event_type: str) -> None:
    """Called inside the caller's transaction; the caller commits."""
    settings = get_settings()
    event = cloud_event(doc, event_type)
    if doc.status != "ready" or event_type == "deleted":
        return  # only validated documents are distributed
    session.add(AuditEvent(document_id=doc.id, action=f"event.{event_type}", actor_id="system",
                           detail=f"v{doc.version} → {', '.join(targets_for(doc.family)) or 'aucun outil'}"))
    if settings.events_backend == "eventgrid":
        for target in targets_for(doc.family):
            _upsert(session, doc, target, status="pending", detail="Envoyé, en attente de confirmation")
        try:
            from azure.eventgrid import EventGridPublisherClient
            from azure.identity import DefaultAzureCredential

            EventGridPublisherClient(settings.eventgrid_endpoint, DefaultAzureCredential()).send([event])
        except Exception:
            log.exception("Event Grid publish failed for %s", doc.id)
            for target in targets_for(doc.family):
                _upsert(session, doc, target, status="failed", detail="Publication impossible, à rejouer")
    else:
        _simulate(session, doc)
