"""API local de la Estación (FastAPI en 127.0.0.1:8765).

  GET    /salud                    versión, GPU, modelos instalados, modos, carpeta de salida
  POST   /trabajos/descargar       {url} → trabajo
  POST   /trabajos/separar         multipart: archivo, modo, nombre → trabajo
  POST   /trabajos/actualizar      actualiza yt-dlp → trabajo
  GET    /trabajos                 últimos trabajos
  GET    /trabajos/{id}            estado, progreso y resultado
  DELETE /trabajos/{id}            cancelar
  GET    /archivos/{id}            descarga un resultado (WAV)
  GET    /config · PUT /config     carpeta de salida (la que ve el iPhone)
  DELETE /cache                    vacía la caché de separaciones
  POST   /asistente                {texto, contexto, historial} → {respuesta, acciones} (Ollama local)
"""

from __future__ import annotations

import re
import shutil
import threading
import uuid
from pathlib import Path
from typing import Any, Callable

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel

from . import VERSION
from .asistente import Asistente
from .config import ORIGENES, Config
from .descargar import Descargador, es_link
from .separar import MODOS, Separador, separar
from .trabajos import Avance, Cola, Trabajo


def nombre_seguro(n: str) -> str:
    n = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", n).strip(" .")
    return n[:80] or "audio"


def info_gpu() -> dict[str, Any]:
    try:
        import torch

        if torch.cuda.is_available():
            p = torch.cuda.get_device_properties(0)
            return {"cuda": True, "nombre": p.name, "vram_gb": round(p.total_memory / 1024**3, 1), "torch": torch.__version__}
        return {"cuda": False, "nombre": None, "vram_gb": 0, "torch": torch.__version__}
    except Exception as e:  # noqa: BLE001
        return {"cuda": False, "nombre": None, "vram_gb": 0, "error": str(e)}


class PedidoDescarga(BaseModel):
    url: str


class PedidoConfig(BaseModel):
    salida: str


class PedidoAsistente(BaseModel):
    texto: str
    contexto: dict[str, Any] = {}
    historial: list[dict[str, str]] = []


def crear_app(
    cfg: Config,
    separador: Separador,
    descargador: Descargador,
    gpu: Callable[[], dict[str, Any]] = info_gpu,
    asistente: Asistente | None = None,
) -> FastAPI:
    ia = asistente or Asistente()
    app = FastAPI(title="Estación de Onda", version=VERSION)
    cola = Cola()
    app.state.cola = cola

    app.add_middleware(
        CORSMiddleware,
        allow_origins=ORIGENES,
        allow_methods=["GET", "POST", "PUT", "DELETE"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def red_privada(request: Request, call_next):  # type: ignore[no-untyped-def]
        # Chrome antiguo pedía esta cabecera para que una página https llame a localhost.
        # Chrome actual muestra un permiso de "red local" (la app lo pide con targetAddressSpace).
        resp = await call_next(request)
        if request.method == "OPTIONS":
            resp.headers["Access-Control-Allow-Private-Network"] = "true"
        return resp

    # La GPU se consulta una vez y en segundo plano (importar torch tarda unos segundos)
    estado_gpu: dict[str, Any] = {"cuda": None}

    def leer_gpu() -> None:
        estado_gpu.update(gpu())

    threading.Thread(target=leer_gpu, daemon=True).start()

    def copiar_a_salida(carpeta: str, archivos: list[tuple[str, Path]]) -> str | None:
        """Copia los resultados a la carpeta sincronizada (iPhone). Si falla, no se pierde el trabajo."""
        try:
            destino = cfg.salida / nombre_seguro(carpeta)
            destino.mkdir(parents=True, exist_ok=True)
            for nombre, p in archivos:
                shutil.copyfile(p, destino / f"{nombre_seguro(nombre)}{p.suffix}")
            return str(destino)
        except OSError as e:
            print(f"[aviso] No pude copiar a {cfg.salida}: {e}")
            return None

    @app.get("/salud")
    def salud() -> dict[str, Any]:
        return {
            "app": "onda-estacion",
            "version": VERSION,
            "gpu": estado_gpu,
            "modelos": separador.instalados(),
            "modos": [{"id": m.id, "nombre": m.nombre, "descripcion": m.descripcion} for m in MODOS.values()],
            "salida": str(cfg.salida),
            "ytdlp": descargador.version(),
            "ocupada": cola.ocupada(),
            "asistente": ia.estado(),
        }

    @app.post("/asistente")
    def pedir_asistente(p: PedidoAsistente) -> dict[str, Any]:
        texto = p.texto.strip()[:1000]
        if not texto:
            raise HTTPException(400, "Escribe qué quieres hacer")
        estado = ia.estado()
        if not estado["disponible"]:
            raise HTTPException(503, estado.get("motivo", "El asistente no está disponible"))
        historial = [m for m in p.historial if m.get("role") in ("user", "assistant") and isinstance(m.get("content"), str)]
        try:
            return ia.pedir(texto, p.contexto, historial)
        except OSError as e:
            raise HTTPException(503, f"Ollama no respondió: {e}") from e

    @app.get("/config")
    def ver_config() -> dict[str, str]:
        return {"salida": str(cfg.salida)}

    @app.put("/config")
    def cambiar_config(p: PedidoConfig) -> dict[str, str]:
        nueva = Path(p.salida).expanduser()
        try:
            nueva.mkdir(parents=True, exist_ok=True)
        except OSError as e:
            raise HTTPException(400, f"No puedo usar esa carpeta: {e}") from e
        cfg.salida = nueva
        cfg.guardar()
        return {"salida": str(cfg.salida)}

    @app.post("/trabajos/descargar")
    def pedir_descarga(p: PedidoDescarga) -> dict[str, Any]:
        url = p.url.strip()
        if not es_link(url):
            raise HTTPException(400, "Eso no parece un link (debe empezar con http:// o https://)")

        def trabajo(avance: Avance, t: Trabajo) -> dict[str, Any]:
            d = descargador.descargar(url, cfg.trabajo / f"dl-{t.id}", avance)
            carpeta = copiar_a_salida(d.titulo, [(d.titulo, d.archivo)])
            return {
                "titulo": d.titulo,
                "duracion": d.duracion,
                "miniatura": d.miniatura,
                "archivo": cola.registrar_archivo(d.archivo),
                "carpeta": carpeta,
            }

        t = cola.agregar("descargar", url, trabajo)
        return cola.obtener(t.id)  # type: ignore[return-value]

    @app.post("/trabajos/separar")
    async def pedir_separacion(
        archivo: UploadFile = File(...),
        modo: str = Form("rapido4"),
        nombre: str = Form("audio"),
    ) -> dict[str, Any]:
        if modo not in MODOS:
            raise HTTPException(400, f"Modo desconocido: {modo}")
        entrada = cfg.trabajo / f"in-{uuid.uuid4().hex}.wav"
        with entrada.open("wb") as f:
            while bloque := await archivo.read(1 << 20):
                f.write(bloque)
        if entrada.stat().st_size < 44:
            entrada.unlink(missing_ok=True)
            raise HTTPException(400, "El archivo llegó vacío")

        def trabajo(avance: Avance, t: Trabajo) -> dict[str, Any]:
            try:
                stems, cache = separar(cfg, separador, entrada, modo, avance)
            finally:
                entrada.unlink(missing_ok=True)
            carpeta = copiar_a_salida(f"{nombre} ({MODOS[modo].nombre})", [(f"{nombre} - {s.nombre}", s.archivo) for s in stems])
            return {
                "nombre": nombre,
                "modo": modo,
                "desde_cache": cache,
                "stems": [{"nombre": s.nombre, "archivo": cola.registrar_archivo(s.archivo)} for s in stems],
                "carpeta": carpeta,
            }

        t = cola.agregar("separar", f"{nombre} · {MODOS[modo].nombre}", trabajo)
        return cola.obtener(t.id)  # type: ignore[return-value]

    @app.post("/trabajos/actualizar")
    def pedir_actualizacion() -> dict[str, Any]:
        t = cola.agregar("actualizar", "Actualizar descargador", lambda avance, t: {"ytdlp": descargador.actualizar(avance)})
        return cola.obtener(t.id)  # type: ignore[return-value]

    @app.get("/trabajos")
    def trabajos() -> list[dict[str, Any]]:
        return cola.lista()

    @app.get("/trabajos/{tid}")
    def ver_trabajo(tid: str) -> dict[str, Any]:
        t = cola.obtener(tid)
        if not t:
            raise HTTPException(404, "No existe ese trabajo")
        return t

    @app.delete("/trabajos/{tid}")
    def cancelar(tid: str) -> dict[str, bool]:
        return {"cancelado": cola.cancelar(tid)}

    @app.get("/archivos/{fid}")
    def archivo(fid: str) -> FileResponse:
        p = cola.archivo(fid)
        if not p or not p.exists():
            raise HTTPException(404, "No existe ese archivo")
        return FileResponse(p, media_type="audio/wav", filename=p.name)

    @app.delete("/cache")
    def vaciar_cache() -> dict[str, Any]:
        if cola.ocupada():
            raise HTTPException(409, "Hay trabajos en curso; espera a que terminen")
        liberado = sum(f.stat().st_size for f in cfg.cache.rglob("*") if f.is_file())
        shutil.rmtree(cfg.cache, ignore_errors=True)
        cfg.cache.mkdir(parents=True, exist_ok=True)
        return {"liberado_mb": round(liberado / 1024**2, 1)}

    return app
