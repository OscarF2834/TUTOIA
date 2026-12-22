"""Gestión cooperativa de heartbeat en hilo daemon para reservas EVALUATING_TURN en V2."""
from collections.abc import Callable
from datetime import datetime, timezone
import threading
from uuid import UUID


def as_utc(value: datetime) -> datetime:
    """Normaliza un datetime naive o aware a UTC."""
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def start_turn_heartbeat(
    heartbeat_fn: Callable[[UUID, str, datetime], bool] | None,
    session_id: UUID,
    lock_token: str,
    ttl_seconds: float,
) -> tuple[threading.Event, threading.Thread | None]:
    """Inicia un hilo daemon que renueva periódicamente la reserva mientras dura la evaluación."""
    stop_event = threading.Event()
    if heartbeat_fn is None:
        return stop_event, None
    interval = min(10.0, max(0.01, ttl_seconds / 3.0))

    def _beat() -> None:
        while not stop_event.wait(interval):
            try:
                if not heartbeat_fn(session_id, lock_token, datetime.now(timezone.utc)):
                    break
            except Exception:
                break

    thread = threading.Thread(target=_beat, name=f"v2-eval-hb-{str(session_id)[:8]}", daemon=True)
    thread.start()
    return stop_event, thread


def stop_turn_heartbeat(stop_event: threading.Event, thread: threading.Thread | None) -> None:
    """Detiene limpiamente el hilo de heartbeat antes de finalizar o liberar la reserva."""
    stop_event.set()
    if thread is not None and thread.is_alive():
        thread.join(timeout=1.0)
