"""Cola de trabajos: uno a la vez (la GPU es una sola), con progreso y resultados.

Cada trabajo es una función que recibe `avance(progreso 0..1, mensaje)` y devuelve
un diccionario de resultado; los archivos que produce se registran con un id
para descargarlos por GET /archivos/{id} (nunca se exponen rutas).
"""

from __future__ import annotations

import queue
import threading
import time
import traceback
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

Avance = Callable[[float, str], None]


class Cancelado(Exception):
    """El trabajo se canceló antes de terminar."""


@dataclass
class Trabajo:
    id: str
    tipo: str
    descripcion: str
    estado: str = "en_cola"  # en_cola | trabajando | listo | error | cancelado
    progreso: float = 0.0
    mensaje: str = "En cola…"
    resultado: dict[str, Any] | None = None
    error: str | None = None
    creado: float = field(default_factory=time.time)
    cancelar: bool = False

    def publico(self, posicion: int | None) -> dict[str, Any]:
        return {
            "id": self.id,
            "tipo": self.tipo,
            "descripcion": self.descripcion,
            "estado": self.estado,
            "progreso": round(self.progreso, 3),
            "mensaje": self.mensaje,
            "resultado": self.resultado,
            "error": self.error,
            "posicion": posicion,
        }


class Cola:
    def __init__(self) -> None:
        self._trabajos: dict[str, Trabajo] = {}
        self._funciones: dict[str, Callable[[Avance, Trabajo], dict[str, Any]]] = {}
        self._archivos: dict[str, Path] = {}
        self._pendientes: queue.Queue[str] = queue.Queue()
        self._lock = threading.Lock()
        self._hilo = threading.Thread(target=self._trabajar, name="estacion-cola", daemon=True)
        self._hilo.start()

    # ---------- Archivos ----------

    def registrar_archivo(self, ruta: Path) -> str:
        fid = uuid.uuid4().hex
        with self._lock:
            self._archivos[fid] = ruta
        return fid

    def archivo(self, fid: str) -> Path | None:
        with self._lock:
            return self._archivos.get(fid)

    # ---------- Trabajos ----------

    def agregar(self, tipo: str, descripcion: str, fn: Callable[[Avance, Trabajo], dict[str, Any]]) -> Trabajo:
        t = Trabajo(id=uuid.uuid4().hex[:12], tipo=tipo, descripcion=descripcion)
        with self._lock:
            self._trabajos[t.id] = t
            self._funciones[t.id] = fn
        self._pendientes.put(t.id)
        return t

    def obtener(self, tid: str) -> dict[str, Any] | None:
        with self._lock:
            t = self._trabajos.get(tid)
            if not t:
                return None
            pos = None
            if t.estado == "en_cola":
                en_cola = [x for x in self._trabajos.values() if x.estado == "en_cola"]
                en_cola.sort(key=lambda x: x.creado)
                pos = next((i for i, x in enumerate(en_cola) if x.id == tid), None)
            return t.publico(pos)

    def lista(self) -> list[dict[str, Any]]:
        with self._lock:
            ts = sorted(self._trabajos.values(), key=lambda x: x.creado, reverse=True)[:30]
        return [self.obtener(t.id) for t in ts if t]  # type: ignore[misc]

    def cancelar(self, tid: str) -> bool:
        with self._lock:
            t = self._trabajos.get(tid)
            if not t or t.estado in ("listo", "error", "cancelado"):
                return False
            t.cancelar = True
            if t.estado == "en_cola":
                t.estado = "cancelado"
                t.mensaje = "Cancelado"
            return True

    def ocupada(self) -> bool:
        with self._lock:
            return any(t.estado in ("en_cola", "trabajando") for t in self._trabajos.values())

    def esperar(self, tid: str, timeout: float = 30) -> dict[str, Any] | None:
        """Para los tests: espera a que el trabajo termine."""
        fin = time.time() + timeout
        while time.time() < fin:
            t = self.obtener(tid)
            if t and t["estado"] in ("listo", "error", "cancelado"):
                return t
            time.sleep(0.02)
        return self.obtener(tid)

    def _trabajar(self) -> None:
        while True:
            tid = self._pendientes.get()
            with self._lock:
                t = self._trabajos.get(tid)
                fn = self._funciones.pop(tid, None)
                if not t or not fn or t.estado == "cancelado":
                    continue
                t.estado = "trabajando"
                t.mensaje = "Empezando…"

            def avance(p: float, msg: str, t: Trabajo = t) -> None:
                if t.cancelar:
                    raise Cancelado()
                with self._lock:
                    t.progreso = max(t.progreso, min(1.0, p))
                    t.mensaje = msg

            try:
                res = fn(avance, t)
                with self._lock:
                    t.resultado = res
                    t.estado = "listo"
                    t.progreso = 1.0
                    t.mensaje = "Listo"
            except Cancelado:
                with self._lock:
                    t.estado = "cancelado"
                    t.mensaje = "Cancelado"
            except Exception as e:  # noqa: BLE001 — cualquier falla se informa a la app
                traceback.print_exc()
                with self._lock:
                    t.estado = "error"
                    t.error = str(e) or e.__class__.__name__
                    t.mensaje = "Error"
