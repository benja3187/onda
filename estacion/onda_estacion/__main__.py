"""Arranque: `python -m onda_estacion` (lo llama iniciar_estacion.bat)."""

from __future__ import annotations

import uvicorn

from . import VERSION
from .app import crear_app
from .config import PUERTO, cargar
from .descargar import DescargadorReal
from .separar import SeparadorReal


def main() -> None:
    cfg = cargar()
    app = crear_app(cfg, SeparadorReal(cfg), DescargadorReal())
    print(f"\n  Estación de Onda {VERSION}")
    print(f"  http://127.0.0.1:{PUERTO}  (deja esta ventana abierta)")
    print(f"  Modelos y caché: {cfg.base}")
    print(f"  Resultados para el iPhone: {cfg.salida}\n")
    # Solo en este PC: 127.0.0.1 no es accesible desde la red
    uvicorn.run(app, host="127.0.0.1", port=PUERTO, log_level="warning")


if __name__ == "__main__":
    main()
