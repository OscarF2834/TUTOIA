"""Puertos del dominio exclusivos para salvaguardas operativas de TutoIA V2."""
from typing import Protocol


class V2RateLimiterPort(Protocol):
    """Puerto para control acotado de tasa de solicitudes en endpoints V2."""

    def check_and_record(self, client_key: str) -> None:
        """Verifica cuota disponible para la clave dada o lanza excepción de dominio."""
