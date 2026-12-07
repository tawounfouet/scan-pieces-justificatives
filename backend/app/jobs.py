"""Job queue: a jobs table polled with SKIP LOCKED, or Azure Service Bus."""

from datetime import timedelta
from functools import lru_cache
from typing import Protocol

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from .config import get_settings
from .models import Job, now

MAX_ATTEMPTS = 3


class Queue(Protocol):
    def enqueue(self, session: Session, document_id: str) -> None: ...


class DbQueue:
    def enqueue(self, session: Session, document_id: str) -> None:
        session.add(Job(document_id=document_id))

    def claim(self, session: Session) -> Job | None:
        stmt = (
            select(Job)
            .where(Job.status == "queued", Job.available_at <= now())
            .order_by(Job.id)
            .limit(1)
        )
        if session.bind.dialect.name == "postgresql":
            stmt = stmt.with_for_update(skip_locked=True)
        job = session.scalars(stmt).first()
        if job is None:
            return None
        job.status, job.locked_at, job.attempts = "running", now(), job.attempts + 1
        session.commit()
        return job

    def complete(self, session: Session, job: Job) -> None:
        job.status = "done"
        session.commit()

    def fail(self, session: Session, job: Job, error: str) -> None:
        job.error = error[:2000]
        if job.attempts >= MAX_ATTEMPTS:
            job.status = "dead"  # dead-letter: replay with POST /v1/documents/{id}/reprocess
        else:
            job.status = "queued"
            job.available_at = now() + timedelta(seconds=30 * job.attempts)
        session.commit()

    def requeue_stuck(self, session: Session, after: timedelta = timedelta(minutes=10)) -> int:
        result = session.execute(
            update(Job).where(Job.status == "running", Job.locked_at < now() - after).values(status="queued")
        )
        session.commit()
        return result.rowcount or 0


class ServiceBusQueue:
    def __init__(self):
        from azure.identity import DefaultAzureCredential
        from azure.servicebus import ServiceBusClient

        settings = get_settings()
        self.client = ServiceBusClient(settings.servicebus_namespace, credential=DefaultAzureCredential())
        self.queue_name = settings.servicebus_queue

    def enqueue(self, session: Session, document_id: str) -> None:
        from azure.servicebus import ServiceBusMessage

        # Sent after the caller commits the document row; message id makes retries idempotent.
        with self.client.get_queue_sender(self.queue_name) as sender:
            sender.send_messages(ServiceBusMessage(document_id, message_id=document_id))


@lru_cache
def get_queue() -> Queue:
    return ServiceBusQueue() if get_settings().queue_backend == "servicebus" else DbQueue()
