"""Separación de stems con audio-separator (Demucs, BS-Roformer, MDX23C) en CUDA.

Modos (los nombres de modelos se verificaron en la lista de audio-separator 0.48):
  rapido4   4 stems con htdemucs (rápido; recomendado en una GPU de 4 GB)
  seis      6 stems con htdemucs_6s
  calidad6  6 stems con BS-Roformer-SW (mejor calidad, más lento)
  bateria   htdemucs y luego la batería por piezas con MDX23C DrumSep
  coros     htdemucs y luego la voz en principal / coros con Mel-Roformer Karaoke

Caché: misma canción (sha256 del audio) + mismo modo = resultado guardado.
"""

from __future__ import annotations

import hashlib
import json
import re
import shutil
import threading
import time
import wave
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Protocol

from .config import Config

Avance = Callable[[float, str], None]

M_HTDEMUCS = "htdemucs.yaml"
M_6S = "htdemucs_6s.yaml"
M_SW = "BS-Roformer-SW.ckpt"
M_DRUMSEP = "MDX23C-DrumSep-aufr33-jarredou.ckpt"
M_KARAOKE = "mel_band_roformer_karaoke_aufr33_viperx_sdr_10.1956.ckpt"


@dataclass(frozen=True)
class Modo:
    id: str
    nombre: str
    descripcion: str
    modelos: tuple[str, ...]


MODOS: dict[str, Modo] = {
    m.id: m
    for m in [
        Modo("rapido4", "4 stems (rápido)", "Voz, batería, bajo y otros", (M_HTDEMUCS,)),
        Modo("seis", "6 stems", "Suma guitarra y piano", (M_6S,)),
        Modo("calidad6", "6 stems (máxima calidad)", "BS-Roformer: mejor, pero lento en 4 GB", (M_SW,)),
        Modo("bateria", "Batería por piezas", "Bombo, caja, hi-hat, toms y platillos (+ voz, bajo, otros)", (M_HTDEMUCS, M_DRUMSEP)),
        Modo("coros", "Voz principal y coros", "Voz principal, coros e instrumental", (M_HTDEMUCS, M_KARAOKE)),
    ]
}

# Nombre del stem (como lo escribe cada modelo) → nombre en español y orden en la app
NOMBRES = {
    "vocals": "Voz",
    "drums": "Batería",
    "bass": "Bajo",
    "other": "Otros",
    "guitar": "Guitarra",
    "piano": "Piano",
    "instrumental": "Instrumental",
    "kick": "Bombo",
    "snare": "Caja",
    "toms": "Toms",
    "hh": "Hi-hat",
    "hihat": "Hi-hat",
    "ride": "Ride",
    "crash": "Platillos",
    "cymbals": "Platillos",
}


def nombre_stem(archivo: str) -> str:
    """audio-separator nombra 'cancion_(Vocals)_modelo.wav' → 'Voz'."""
    m = re.search(r"\(([^)]+)\)", archivo)
    clave = (m.group(1) if m else Path(archivo).stem).strip().lower()
    return NOMBRES.get(clave, clave.capitalize())


@dataclass
class Stem:
    nombre: str
    archivo: Path


class Separador(Protocol):
    """Separa `entrada` con `modelo` dentro de `salida`; devuelve {nombre original del stem: archivo}."""

    def separar(self, entrada: Path, modelo: str, salida: Path) -> dict[str, Path]: ...

    def instalados(self) -> list[str]: ...


def huella(archivo: Path) -> str:
    h = hashlib.sha256()
    with archivo.open("rb") as f:
        for bloque in iter(lambda: f.read(1 << 20), b""):
            h.update(bloque)
    return h.hexdigest()[:24]


def duracion_wav(archivo: Path) -> float:
    try:
        with wave.open(str(archivo), "rb") as w:
            return w.getnframes() / float(w.getframerate())
    except (wave.Error, OSError, EOFError):
        return 0.0


def _sumar_wavs(archivos: list[Path], destino: Path) -> None:
    """Suma varios stems (para 'instrumental' en el modo coros)."""
    import numpy as np
    import soundfile as sf

    total = None
    sr = 44100
    for a in archivos:
        data, sr = sf.read(str(a), dtype="float32", always_2d=True)
        if total is None:
            total = data.copy()
        else:
            n = min(len(total), len(data))
            total = total[:n] + data[:n]
    if total is not None:
        sf.write(str(destino), total, sr, subtype="FLOAT")


def separar(cfg: Config, sep: Separador, entrada: Path, modo_id: str, avance: Avance) -> tuple[list[Stem], bool]:
    """Separa y devuelve (stems, desde_cache). Los stems quedan en la caché."""
    modo = MODOS[modo_id]
    clave = f"{huella(entrada)}-{modo.id}"
    carpeta = cfg.cache / clave
    meta = carpeta / "stems.json"
    if meta.exists():
        data = json.loads(meta.read_text(encoding="utf-8"))
        stems = [Stem(s["nombre"], carpeta / s["archivo"]) for s in data["stems"]]
        if all(s.archivo.exists() for s in stems):
            avance(1.0, "Listo (ya estaba separado)")
            return stems, True
    shutil.rmtree(carpeta, ignore_errors=True)
    carpeta.mkdir(parents=True, exist_ok=True)

    dur = max(1.0, duracion_wav(entrada))
    pasos = len(modo.modelos)

    def correr(paso: int, modelo: str, archivo: Path, sub: str) -> dict[str, Path]:
        """Corre un modelo mostrando un progreso estimado (audio-separator no informa avance)."""
        destino = carpeta / sub
        destino.mkdir(exist_ok=True)
        estimado = dur * cfg.velocidad.get(modelo, 1.0)
        inicio = time.time()
        listo = threading.Event()
        resultado: dict[str, Path] = {}
        error: list[BaseException] = []

        def trabajar() -> None:
            try:
                resultado.update(sep.separar(archivo, modelo, destino))
            except BaseException as e:  # noqa: BLE001
                error.append(e)
            finally:
                listo.set()

        threading.Thread(target=trabajar, daemon=True).start()
        while not listo.wait(0.5):
            frac = min(0.95, (time.time() - inicio) / max(1.0, estimado))
            avance((paso + frac) / pasos, f"Separando ({paso + 1}/{pasos})… ~{max(0, int(estimado - (time.time() - inicio)))} s")
        if error:
            raise error[0]
        # Nombres cortos ("Vocals.wav"): audio-separator encadena nombres en cada paso
        # y Windows no admite rutas de más de 260 caracteres.
        cortos: dict[str, Path] = {}
        for n, p in resultado.items():
            corto = destino / f"{re.sub(r'[^A-Za-z0-9_-]', '_', n)[:40]}.wav"
            if p != corto:
                p.replace(corto)
            cortos[n] = corto
        resultado = cortos
        # Recalibrar la estimación de velocidad (promedio móvil)
        real = (time.time() - inicio) / dur
        prev = cfg.velocidad.get(modelo)
        cfg.velocidad[modelo] = real if prev is None else prev * 0.5 + real * 0.5
        cfg.guardar()
        return resultado

    base = correr(0, modo.modelos[0], entrada, "paso1")
    finales: list[Stem] = []
    if modo.id == "bateria":
        drums = _buscar(base, "drums")
        piezas = correr(1, M_DRUMSEP, drums, "paso2")
        finales = [Stem(nombre_stem(n), p) for n, p in piezas.items()]
        finales += [Stem(nombre_stem(n), p) for n, p in base.items() if "drums" not in n.lower()]
    elif modo.id == "coros":
        voz = _buscar(base, "vocals")
        partes = correr(1, M_KARAOKE, voz, "paso2")
        # El modelo karaoke deja la voz principal en "Vocals" y lo demás (coros) en "Instrumental"
        for n, p in partes.items():
            finales.append(Stem("Voz principal" if "vocal" in n.lower() else "Coros", p))
        inst = carpeta / "instrumental.wav"
        _sumar_wavs([p for n, p in base.items() if "vocals" not in n.lower()], inst)
        finales.append(Stem("Instrumental", inst))
    else:
        finales = [Stem(nombre_stem(n), p) for n, p in base.items()]

    orden = list(dict.fromkeys(NOMBRES.values())) + ["Voz principal", "Coros"]
    finales.sort(key=lambda s: orden.index(s.nombre) if s.nombre in orden else 99)
    meta.write_text(
        json.dumps(
            {"modo": modo.id, "stems": [{"nombre": s.nombre, "archivo": str(s.archivo.relative_to(carpeta))} for s in finales]},
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    avance(1.0, "Listo")
    return finales, False


def _buscar(stems: dict[str, Path], clave: str) -> Path:
    for n, p in stems.items():
        if clave in n.lower():
            return p
    raise RuntimeError(f"El modelo no entregó el stem '{clave}'")


class SeparadorReal:
    """audio-separator en la GPU. Mantiene cargado el último modelo (cargarlo tarda)."""

    def __init__(self, cfg: Config) -> None:
        self.cfg = cfg
        self._sep = None
        self._modelo: str | None = None
        self._lock = threading.Lock()

    def instalados(self) -> list[str]:
        if not self.cfg.modelos.exists():
            return []
        return sorted(p.name for p in self.cfg.modelos.iterdir() if p.suffix in (".ckpt", ".yaml", ".th", ".onnx", ".pth"))

    def separar(self, entrada: Path, modelo: str, salida: Path) -> dict[str, Path]:
        from audio_separator.separator import Separator  # import lento: solo cuando hace falta

        with self._lock:
            if self._sep is None or self._modelo != modelo:
                self._sep = Separator(
                    model_file_dir=str(self.cfg.modelos),
                    output_dir=str(salida),
                    output_format="WAV",
                    use_autocast=True,  # media precisión: menos VRAM (la RTX 2050 tiene 4 GB)
                    mdxc_params={"segment_size": 256, "override_model_segment_size": False, "batch_size": 1, "overlap": 8, "pitch_shift": 0},
                    demucs_params={"segment_size": "Default", "shifts": 1, "overlap": 0.25, "segments_enabled": True},
                )
                self._sep.load_model(model_filename=modelo)
                self._modelo = modelo
            self._sep.output_dir = str(salida)
            if getattr(self._sep, "model_instance", None) is not None:
                self._sep.model_instance.output_dir = str(salida)
            archivos = self._sep.separate(str(entrada))
        out: dict[str, Path] = {}
        for a in archivos:
            p = Path(a)
            if not p.is_absolute():
                p = salida / p
            m = re.search(r"\(([^)]+)\)", p.name)
            out[m.group(1) if m else p.stem] = p
        return out
