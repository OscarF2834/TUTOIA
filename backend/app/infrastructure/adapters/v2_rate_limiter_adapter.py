"""Adaptadores de control de tasa y presupuesto explícito de cuota para TutoIA V2 (SRP)."""
import asyncio
from collections import OrderedDict, deque
from collections.abc import Callable
import threading
import time

from app.domain.exceptions.aura_v2_exceptions import V2SpeechRateLimitExceededError
from app.domain.exceptions.fdc_exceptions import AiProviderUnavailableError
from app.domain.ports.aura_v2_ports import V2RateLimiterPort
from app.domain.ports.defense_ai_ports import SpeechTtsPort, SynthesizedAudio


class SlidingWindowRateLimiter:
    """Limitador en memoria con ventana deslizante y cota dura de claves retenidas (LRU)."""

    def __init__(
        self,
        max_requests: int = 20,
        window_seconds: float = 60.0,
        max_tracked_clients: int = 256,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._max_requests = max(1, int(max_requests))
        self._window_seconds = max(1.0, float(window_seconds))
        self._max_tracked_clients = max(1, int(max_tracked_clients))
        self._clock = clock
        self._lock = threading.Lock()
        self._buckets: OrderedDict[str, deque[float]] = OrderedDict()

    @property
    def tracked_clients_count(self) -> int:
        """Cantidad actual de claves activas retenidas en memoria."""
        with self._lock:
            return len(self._buckets)

    def check_and_record(self, client_key: str) -> None:
        """Verifica cuota por cliente purgando marcas expiradas y acotando memoria."""
        safe_key = (client_key or "anonymous").strip()[:64] or "anonymous"
        now = self._clock()
        cutoff = now - self._window_seconds
        with self._lock:
            bucket = self._buckets.get(safe_key)
            if bucket is not None:
                while bucket and bucket[0] <= cutoff:
                    bucket.popleft()
                self._buckets.move_to_end(safe_key)
            else:
                self._evict_expired_or_oldest(cutoff)
                bucket = deque()
                self._buckets[safe_key] = bucket

            if len(bucket) >= self._max_requests:
                retry_after = max(1, int(round(self._window_seconds - (now - bucket[0]))))
                raise V2SpeechRateLimitExceededError(
                    message="Demasiadas solicitudes de síntesis de voz en TutoIA V2. Intenta nuevamente en unos segundos.",
                    context={
                        "max_requests": self._max_requests,
                        "window_seconds": int(self._window_seconds),
                        "retry_after_seconds": retry_after,
                    },
                )
            bucket.append(now)

    def _evict_expired_or_oldest(self, cutoff: float) -> None:
        expired = [k for k, ts in self._buckets.items() if not ts or ts[-1] <= cutoff]
        for key in expired:
            self._buckets.pop(key, None)
        while len(self._buckets) >= self._max_tracked_clients:
            self._buckets.popitem(last=False)


class QuotaGuardedTtsAdapter:
    """Envuelve un proveedor TTS opcional (ej. Gemini opt-in) bajo cuota estricta."""

    def __init__(self, inner: SpeechTtsPort, quota_limiter: V2RateLimiterPort) -> None:
        self._inner = inner
        self._quota_limiter = quota_limiter

    def _check_quota(self) -> None:
        try:
            self._quota_limiter.check_and_record("v2_gemini_tts_global_budget")
        except V2SpeechRateLimitExceededError as exc:
            raise AiProviderUnavailableError(
                message="Cuota explícita de respaldo TTS agotada; usar respaldo local del navegador.",
                context={
                    "reason": "opt_in_quota_exhausted",
                    "client_fallback": "browser_speech_synthesis",
                },
            ) from exc

    def synthesize(self, text: str) -> SynthesizedAudio:
        """Verifica cuota explícita antes de invocar síntesis síncrona."""
        self._check_quota()
        return self._inner.synthesize(text)

    async def synthesize_async(self, text: str) -> SynthesizedAudio:
        """Verifica cuota explícita antes de invocar síntesis asíncrona."""
        self._check_quota()
        inner_async = getattr(self._inner, "synthesize_async", None)
        if callable(inner_async):
            return await inner_async(text)
        return await asyncio.to_thread(self._inner.synthesize, text)

    def close(self) -> None:
        """Delega liberación de recursos al adaptador interno."""
        inner_close = getattr(self._inner, "close", None)
        if callable(inner_close):
            inner_close()
