"""Rutas y configuración de la Estación.

Lo pesado (entorno, modelos, caché) vive FUERA de OneDrive, en C:\\OndaEstacion
(o en ONDA_ESTACION_DIR). Los resultados para el iPhone se copian a una
carpeta sincronizada (por defecto OneDrive\\Onda Estación), configurable.
"""

from __future__ import annotations

import json
import os
from dataclasses import asdict, dataclass, field
from pathlib import Path

PUERTO = 8765

# Páginas que pueden usar la Estación (CORS). El resto del mundo no.
ORIGENES = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",  # vite preview / pruebas e2e
    "http://127.0.0.1:4173",
    "https://benja3187.github.io",
]


def base_dir() -> Path:
    return Path(os.environ.get("ONDA_ESTACION_DIR") or r"C:\OndaEstacion")


def salida_por_defecto() -> Path:
    """Carpeta que el iPhone ve en la app Archivos (OneDrive personal si existe)."""
    onedrive = os.environ.get("OneDriveConsumer") or os.environ.get("OneDrive")
    if onedrive and Path(onedrive).exists() and "udd.cl" not in onedrive:
        return Path(onedrive) / "Onda Estación"
    personal = Path.home() / "OneDrive"
    if personal.exists():
        return personal / "Onda Estación"
    return base_dir() / "salida"


@dataclass
class Config:
    base: Path
    salida: Path
    # Segundos de proceso por segundo de audio, por modelo (se recalibra solo después de cada trabajo).
    velocidad: dict[str, float] = field(default_factory=dict)

    @property
    def modelos(self) -> Path:
        return self.base / "modelos"

    @property
    def cache(self) -> Path:
        return self.base / "cache"

    @property
    def trabajo(self) -> Path:
        return self.base / "trabajo"

    @property
    def archivo_config(self) -> Path:
        return self.base / "config.json"

    def crear_carpetas(self) -> None:
        for d in (self.base, self.modelos, self.cache, self.trabajo):
            d.mkdir(parents=True, exist_ok=True)

    def guardar(self) -> None:
        data = asdict(self)
        data["base"] = str(self.base)
        data["salida"] = str(self.salida)
        self.archivo_config.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def cargar(base: Path | None = None) -> Config:
    base = base or base_dir()
    cfg = Config(base=base, salida=salida_por_defecto())
    f = base / "config.json"
    if f.exists():
        try:
            data = json.loads(f.read_text(encoding="utf-8"))
            if data.get("salida"):
                cfg.salida = Path(data["salida"])
            cfg.velocidad = {k: float(v) for k, v in (data.get("velocidad") or {}).items()}
        except (ValueError, OSError):
            pass  # config dañada: se usan los valores por defecto
    cfg.crear_carpetas()
    return cfg
