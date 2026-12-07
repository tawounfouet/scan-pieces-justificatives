"""Worker: takes submitted documents from the queue and runs the pipeline.

    python -m app.worker
"""

import logging
import signal
import time

from .config import get_settings
from .db import SessionLocal, init_db
from .jobs import DbQueue
from .pipeline.runner import process_document

log = logging.getLogger("worker")
_running = True


def _stop(*_):
    global _running
    _running = False


def run_db_queue(poll_seconds: float = 1.0) -> None:
    queue = DbQueue()
    last_sweep = 0.0
    while _running:
        with SessionLocal() as session:
            if time.monotonic() - last_sweep > 60:
                queue.requeue_stuck(session)
                last_sweep = time.monotonic()
            job = queue.claim(session)
            if job is None:
                time.sleep(poll_seconds)
                continue
            try:
                process_document(session, job.document_id)
                queue.complete(session, job)
                log.info("processed %s", job.document_id)
            except Exception as exc:
                session.rollback()
                queue.fail(session, session.merge(job), f"{type(exc).__name__}: {exc}")


def run_service_bus() -> None:
    from azure.identity import DefaultAzureCredential
    from azure.servicebus import ServiceBusClient

    settings = get_settings()
    client = ServiceBusClient(settings.servicebus_namespace, credential=DefaultAzureCredential())
    with client.get_queue_receiver(settings.servicebus_queue, max_wait_time=5) as receiver:
        while _running:
            for message in receiver.receive_messages(max_message_count=5, max_wait_time=5):
                document_id = str(message)
                with SessionLocal() as session:
                    try:
                        process_document(session, document_id)
                        receiver.complete_message(message)
                    except Exception:
                        # Service Bus retries, then moves the message to its dead-letter queue.
                        receiver.abandon_message(message)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    signal.signal(signal.SIGTERM, _stop)
    signal.signal(signal.SIGINT, _stop)
    init_db()
    if get_settings().queue_backend == "servicebus":
        run_service_bus()
    else:
        run_db_queue()


if __name__ == "__main__":
    main()
