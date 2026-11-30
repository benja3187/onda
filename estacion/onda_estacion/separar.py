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
        Modo("rapido4", "4 stems (rápido)", "Voz, batería, bajo y otros · ~20 s", (M_HTDEMUCS,)),
        Modo("seis", "6 stems", "Suma guitarra y piano · ~25 s", (M_6S,)),
        Modo("calidad6", "6 stems (máxima calidad, lento)", "BS-Roformer · ~8 min por canción de 4 min", (M_SW,)),
        Modo("bateria", "Batería por piezas", "Bombo, caja, hi-hat, toms y platillos (+ voz, bajo, otros) · ~2,5 min", (M_HTDEMUCS, M_DRUMSEP)),
        Modo("coros", "Voz principal y coros (lento)", "Voz principal, coros e instrumental · ~7 min por canción de 4 min", (M_HTDEMUCS, M_KARAOKE)),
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
    """Duración en segundos (WAV PCM o de 32 bits flotante, que `wave` no sabe leer)."""
    try:
        with wave.open(str(archivo), "rb") as w:
            return w.getnframes() / float(w.getframerate())
    except (wave.Error, OSError, EOFError):
        pass
    try:
        import soundfile as sf

        return float(sf.info(str(archivo)).duration)
    except Exception:  # noqa: BLE001
        return 0.0


# Segundos de proceso por segundo de audio, medidos en una RTX 2050 (4 GB) con una canción de 4 min.
# Sirven para estimar el progreso hasta que la Estación se recalibra sola con tus canciones.
VELOCIDAD_MEDIDA = {
    M_HTDEMUCS: 0.075,
    M_6S: 0.09,
    M_DRUMSEP: 0.53,
    M_KARAOKE: 1.65,
    M_SW: 2.1,
}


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
        estimado = dur * cfg.velocidad.get(modelo, VELOCIDAD_MEDIDA.get(modelo, 1.0))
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
        if dur >= 30:  # los audios cortos tienen mucho costo fijo: no sirven para calibrar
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
    limitar_cache(cfg, conservar=carpeta)
    return finales, False


LIMITE_CACHE = 3 * 1024**3  # el disco C: está casi lleno: la caché no pasa de 3 GB


def limitar_cache(cfg: Config, conservar: Path | None = None, limite: int = LIMITE_CACHE) -> int:
    """Borra las separaciones más antiguas hasta que la caché quepa en `limite`. Devuelve los bytes liberados."""
    carpetas = []
    for d in cfg.cache.iterdir():
        if d.is_dir():
            tam = sum(f.stat().st_size for f in d.rglob("*") if f.is_file())
            carpetas.append((d.stat().st_mtime, d, tam))
    total = sum(t for _, _, t in carpetas)
    liberado = 0
    for _, d, tam in sorted(carpetas):
        if total <= limite:
            break
        if conservar and d == conservar:
            continue
        shutil.rmtree(d, ignore_errors=True)
        total -= tam
        liberado += tam
    return liberado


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
