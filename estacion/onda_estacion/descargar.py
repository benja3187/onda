"""Descargas con yt-dlp (YouTube, TikTok, Instagram y todo lo que yt-dlp soporte).

yt-dlp corre como proceso aparte (`python -m yt_dlp`): así, al actualizarlo
desde la app, la versión nueva se usa en la siguiente descarga sin reiniciar.
Nunca se usa la shell: el link va como argumento.
"""

from __future__ import annotations

import json
import re
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Protocol

Avance = Callable[[float, str], None]


@dataclass
class Descarga:
    titulo: str
    duracion: float
    miniatura: str | None
    archivo: Path


class Descargador(Protocol):
    def descargar(self, url: str, carpeta: Path, avance: Avance) -> Descarga: ...

    def version(self) -> str: ...

    def actualizar(self, avance: Avance) -> str: ...


def es_link(url: str) -> bool:
    return bool(re.match(r"^https?://[^\s]+$", url.strip()))


def _sin_ventana() -> dict:
    # En Windows, que no aparezca una consola por cada proceso
    return {"creationflags": subprocess.CREATE_NO_WINDOW} if sys.platform == "win32" else {}


class DescargadorReal:
    def __init__(self, python: str = sys.executable) -> None:
        self.python = python

    def _ytdlp(self, *args: str) -> list[str]:
        return [self.python, "-m", "yt_dlp", "--no-playlist", "--no-warnings", *args]

    def version(self) -> str:
        try:
            r = subprocess.run([self.python, "-m", "yt_dlp", "--version"], capture_output=True, text=True, timeout=30, **_sin_ventana())
            return r.stdout.strip() or "?"
        except (OSError, subprocess.SubprocessError):
            return "no instalado"

    def descargar(self, url: str, carpeta: Path, avance: Avance) -> Descarga:
        if not es_link(url):
            raise ValueError("Eso no parece un link (debe empezar con http:// o https://)")
        carpeta.mkdir(parents=True, exist_ok=True)
        avance(0.02, "Leyendo el link…")
        info = subprocess.run(self._ytdlp("-J", url), capture_output=True, text=True, encoding="utf-8", timeout=120, **_sin_ventana())
        if info.returncode != 0:
            raise RuntimeError(_error_ytdlp(info.stderr))
        meta = json.loads(info.stdout)
        titulo = meta.get("title") or "audio"
        duracion = float(meta.get("duration") or 0)
        miniatura = meta.get("thumbnail")

        destino = carpeta / "%(id)s.%(ext)s"
        cmd = self._ytdlp(
            "-f", "bestaudio/best",
            "-x", "--audio-format", "wav",
            "--newline",
            "--progress-template", "download:PROGRESO %(progress._percent_str)s",
            "-o", str(destino),
            "--print", "after_move:ARCHIVO %(filepath)s",
            url,
        )  # fmt: skip
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8", **_sin_ventana())
        archivo: Path | None = None
        assert proc.stdout is not None
        for linea in proc.stdout:
            linea = linea.strip()
            if linea.startswith("PROGRESO"):
                m = re.search(r"([\d.]+)%", linea)
                if m:
                    avance(0.05 + 0.85 * float(m.group(1)) / 100, f"Descargando… {float(m.group(1)):.0f} %")
            elif linea.startswith("ARCHIVO "):
                archivo = Path(linea[len("ARCHIVO ") :])
                avance(0.95, "Convirtiendo a WAV…")
        err = proc.stderr.read() if proc.stderr else ""
        if proc.wait() != 0 or not archivo or not archivo.exists():
            raise RuntimeError(_error_ytdlp(err))
        return Descarga(titulo=titulo, duracion=duracion, miniatura=miniatura, archivo=archivo)

    def actualizar(self, avance: Avance) -> str:
        avance(0.1, "Actualizando yt-dlp…")
        r = subprocess.run(
            [self.python, "-m", "pip", "install", "--no-cache-dir", "-U", "yt-dlp[default]", "deno"],
            capture_output=True, text=True, timeout=600, **_sin_ventana(),
        )  # fmt: skip
        if r.returncode != 0:
            raise RuntimeError("No se pudo actualizar yt-dlp: " + (r.stderr.strip().splitlines() or ["?"])[-1])
        return self.version()


def _error_ytdlp(stderr: str) -> str:
    """Mensaje corto y claro a partir de la salida de yt-dlp."""
    lineas = [l for l in stderr.strip().splitlines() if "ERROR" in l] or stderr.strip().splitlines() or ["error desconocido"]
    msg = lineas[-1].replace("ERROR: ", "")
    if "Unsupported URL" in msg:
        return "Ese sitio no es compatible con el descargador"
    if "Private video" in msg or "login" in msg.lower() or "sign in" in msg.lower():
        return "Ese contenido es privado o pide iniciar sesión"
    return f"El descargador falló: {msg[:200]}. Prueba 'Actualizar descargador'."
