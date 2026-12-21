"""Decorador de infraestructura V2 para cancelación real de TTS y cupos concurrentes (SRP)."""
import asyncio
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError
import threading
import time

from app.domain.exceptions.aura_v2_exceptions import V2SpeechTimeoutError
from app.domain.ports.defense_ai_ports import SpeechTtsPort, SynthesizedAudio


class _ConcurrencyLease:
    """Concesión idempotente de un cupo de ejecución concurrente."""

    def __init__(self, release_fn: Callable[[], None]) -> None:
        self._release_fn = release_fn
        self._released = False
        self._lock = threading.Lock()

    def release(self) -> None:
        with self._lock:
            if self._released:
                return
            self._released = True
        self._release_fn()


class TimedTtsAdapter:
    """Decorador TTS con cancelación asíncrona cooperativa, cupos acotados y cierre limpio."""

    def __init__(
        self,
        inner: SpeechTtsPort,
        timeout_seconds: float = 10.0,
        max_concurrency: int = 4,
    ) -> None:
        self._inner = inner
        self._timeout_seconds = max(0.05, float(timeout_seconds))
        self._max_concurrency = max(1, int(max_concurrency))
        self._cond = threading.Condition()
        self._in_flight = 0
        self._closed = False
        self._executor: ThreadPoolExecutor | None = None
        self._executor_lock = threading.Lock()

    @property
    def in_flight_count(self) -> int:
        """Cantidad de operaciones actualmente reteniendo cupo concurrente."""
        with self._cond:
            return self._in_flight

    @property
    def is_closed(self) -> bool:
        """Indica si el adaptador liberó sus recursos por apagado."""
        return self._closed

    def synthesize(self, text: str) -> SynthesizedAudio:
        """Ejecuta síntesis síncrona cancelando corrutinas reales si el adaptador es async."""
        self._ensure_open()
        inner_async = getattr(self._inner, "synthesize_async", None)
        if callable(inner_async):
            lease = self._acquire_slot_sync()
            try:
                return asyncio.run(self._await_with_timeout(inner_async(text)))
            finally:
                lease.release()
        return self._run_blocking_in_executor_sync(text)

    async def synthesize_async(self, text: str) -> SynthesizedAudio:
        """Ejecuta síntesis asíncrona sin bloquear el event loop y cancelando tareas en timeout."""
        self._ensure_open()
        lease = await self._acquire_slot_async()
        inner_async = getattr(self._inner, "synthesize_async", None)
        if callable(inner_async):
            try:
                return await self._await_with_timeout(inner_async(text))
            finally:
                lease.release()
        return await self._run_blocking_in_executor_async(text, lease)

    def close(self) -> None:
        """Marca cierre y apaga el ejecutor auxiliar si fue inicializado."""
        self._closed = True
        with self._executor_lock:
            executor = self._executor
            self._executor = None
        if executor is not None:
            executor.shutdown(wait=False, cancel_futures=True)
        inner_close = getattr(self._inner, "close", None)
        if callable(inner_close):
            inner_close()

    def _ensure_open(self) -> None:
        if self._closed:
            raise V2SpeechTimeoutError(
                message="El adaptador de síntesis V2 se encuentra cerrado.",
                context={"timeout_seconds": self._timeout_seconds, "status_code": 504},
            )

    def _get_executor(self) -> ThreadPoolExecutor:
        with self._executor_lock:
            self._ensure_open()
            if self._executor is None:
                self._executor = ThreadPoolExecutor(
                    max_workers=self._max_concurrency,
                    thread_name_prefix="tutoia-v2-tts-sync",
                )
            return self._executor

    def _release_one_slot(self) -> None:
        with self._cond:
            self._in_flight = max(0, self._in_flight - 1)
            self._cond.notify_all()

    def _acquire_slot_sync(self) -> _ConcurrencyLease:
        slot_wait = min(0.25, self._timeout_seconds * 0.5)
        deadline = time.monotonic() + slot_wait
        with self._cond:
            while self._in_flight >= self._max_concurrency:
                remaining = deadline - time.monotonic()
                if remaining <= 0 or self._closed:
                    raise self._saturation_error()
                self._cond.wait(timeout=remaining)
            self._ensure_open()
            self._in_flight += 1
            return _ConcurrencyLease(self._release_one_slot)

    async def _acquire_slot_async(self) -> _ConcurrencyLease:
        slot_wait = min(0.25, self._timeout_seconds * 0.5)
        deadline = time.monotonic() + slot_wait
        while True:
            with self._cond:
                self._ensure_open()
                if self._in_flight < self._max_concurrency:
                    self._in_flight += 1
                    return _ConcurrencyLease(self._release_one_slot)
            if time.monotonic() >= deadline:
                raise self._saturation_error()
            await asyncio.sleep(0.005)

    async def _await_with_timeout(self, coro) -> SynthesizedAudio:
        try:
            return await asyncio.wait_for(coro, timeout=self._timeout_seconds)
        except TimeoutError as exc:
            raise self._timeout_error() from exc

    def _run_blocking_in_executor_sync(self, text: str) -> SynthesizedAudio:
        lease = self._acquire_slot_sync()

        def _worker() -> SynthesizedAudio:
            try:
                return self._inner.synthesize(text)
            finally:
                lease.release()

        try:
            future = self._get_executor().submit(_worker)
        except Exception as exc:
            lease.release()
            raise self._timeout_error() from exc

        try:
            return future.result(timeout=self._timeout_seconds)
        except FuturesTimeoutError as exc:
            future.cancel()
            raise self._timeout_error() from exc

    async def _run_blocking_in_executor_async(
        self,
        text: str,
        lease: _ConcurrencyLease,
    ) -> SynthesizedAudio:
        loop = asyncio.get_running_loop()

        def _worker() -> SynthesizedAudio:
            try:
                return self._inner.synthesize(text)
            finally:
                lease.release()

        try:
            fut = loop.run_in_executor(self._get_executor(), _worker)
        except Exception as exc:
            lease.release()
            raise self._timeout_error() from exc

        try:
            return await asyncio.wait_for(asyncio.shield(fut), timeout=self._timeout_seconds)
        except TimeoutError as exc:
            raise self._timeout_error() from exc

    def _timeout_error(self) -> V2SpeechTimeoutError:
        return V2SpeechTimeoutError(
            message="La síntesis de voz de AURA superó el tiempo máximo de espera permitido.",
            context={
                "timeout_seconds": self._timeout_seconds,
                "status_code": 504,
                "client_fallback": "browser_speech_synthesis",
            },
        )

    def _saturation_error(self) -> V2SpeechTimeoutError:
        return V2SpeechTimeoutError(
            message="Capacidad concurrente del motor de voz V2 ocupada temporalmente.",
            context={
                "timeout_seconds": self._timeout_seconds,
                "status_code": 504,
                "reason": "concurrency_saturation",
                "client_fallback": "browser_speech_synthesis",
            },
        )
