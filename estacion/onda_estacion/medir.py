"""Prueba de velocidad: `python -m onda_estacion.medir [archivo.wav] [modos…]`.

Sin archivo, genera 4 minutos de una mezcla sintética (batería, bajo, acordes y
"voz") para que se pueda medir sin tener música a mano. Guarda la velocidad
medida en config.json (la usa la barra de progreso).
"""

from __future__ import annotations

import sys
import time
from pathlib import Path

from .config import cargar
from .separar import MODOS, SeparadorReal, separar


def mezcla_sintetica(destino: Path, segundos: int = 240, sr: int = 44100) -> None:
    import numpy as np
    import soundfile as sf

    t = np.arange(segundos * sr) / sr
    beat = (t * 2) % 1  # 120 BPM
    bombo = np.sin(2 * np.pi * (50 + 100 * np.exp(-beat * 30)) * t) * np.exp(-beat * 12)
    rng = np.random.default_rng(1)
    caja = rng.standard_normal(len(t)) * np.exp(-((beat + 0.5) % 1) * 25) * 0.4
    bajo = np.sign(np.sin(2 * np.pi * 55 * t)) * 0.2
    acordes = sum(np.sin(2 * np.pi * f * t) for f in (220, 277.2, 329.6)) * 0.08
    voz = np.sin(2 * np.pi * (440 + 30 * np.sin(2 * np.pi * 5 * t)) * t) * 0.25 * (np.sin(2 * np.pi * 0.25 * t) > 0)
    m = (bombo * 0.6 + caja + bajo + acordes + voz) * 0.5
    sf.write(str(destino), np.stack([m, m], axis=1).astype("float32"), sr, subtype="FLOAT")


def main() -> None:
    cfg = cargar()
    args = sys.argv[1:]
    modos = [a for a in args if a in MODOS] or ["rapido4"]
    archivos = [Path(a) for a in args if a not in MODOS]
    if archivos:
        entrada = archivos[0]
    else:
        entrada = cfg.trabajo / "prueba_4min.wav"
        if not entrada.exists():
            print("Generando 4 minutos de audio de prueba…")
            mezcla_sintetica(entrada)
    import shutil

    import soundfile as sf

    from .separar import huella

    # 10 s para descargar y cargar cada modelo antes de medir (la primera vez baja cientos de MB)
    corto = cfg.trabajo / "prueba_10s.wav"
    data, sr = sf.read(str(entrada), frames=10 * 44100, dtype="float32", always_2d=True)
    sf.write(str(corto), data, sr, subtype="FLOAT")

    def avance(p: float, msg: str) -> None:
        print(f"\r  {p * 100:5.1f} %  {msg[:60]:<60}", end="", flush=True)

    sep = SeparadorReal(cfg)
    for modo in modos:
        print(f"\n== {MODOS[modo].nombre} ==")
        try:
            t0 = time.time()
            separar(cfg, sep, corto, modo, avance)
            print(f"\n  preparar (descargar/cargar modelos): {time.time() - t0:.1f} s")
            shutil.rmtree(cfg.cache / f"{huella(entrada)}-{modo}", ignore_errors=True)
            inicio = time.time()
            stems, _ = separar(cfg, sep, entrada, modo, avance)
            print(f"\n  RESULTADO {modo}: {time.time() - inicio:.1f} s → {', '.join(s.nombre for s in stems)}")
        except Exception as e:  # noqa: BLE001 — medir los demás modos igual
            print(f"\n  RESULTADO {modo}: FALLÓ → {type(e).__name__}: {str(e)[:300]}")


if __name__ == "__main__":
    main()
