"""Asistente de IA local: entiende órdenes en español y devuelve acciones para Onda.

Usa Ollama (http://127.0.0.1:11434) con un modelo pequeño (qwen2.5:3b por defecto)
en la GPU del PC. Nada sale del PC. La salida está forzada a JSON con un esquema,
así el modelo no puede inventar formatos; la app igual valida cada acción.
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from typing import Any

OLLAMA = os.environ.get("ONDA_OLLAMA", "http://127.0.0.1:11434")
MODELO = os.environ.get("ONDA_MODELO_IA", "qwen2.5:3b")

TIPOS = [
    "volumen",  # pista, valor (dB), relativo
    "paneo",  # pista, valor (-100 izquierda … 100 derecha)
    "silenciar",  # pista, activo
    "solo",  # pista, activo
    "efecto",  # pista, efecto, preset
    "quitar_efectos",  # pista, efecto (opcional)
    "fade",  # pista, entrada_s, salida_s
    "ducking",  # pista (la de voz), valor (dB que baja la música)
    "destino",  # red
    "procesar",  # pista, proceso
    "renombrar",  # pista, nombre
    "marcador",  # valor (segundo), nombre
    "maestro",  # valor (dB), activo (limitador)
]
EFECTOS = ["eq3", "eq5", "comp", "reverb", "delay", "lowpass", "highpass", "dist", "gate", "pitch"]
REDES = ["tiktok", "reels", "shorts", "youtube", "none"]
PROCESOS = ["normalizar", "quitar_ruido", "quitar_silencios", "invertir", "silenciar_audio"]

ESQUEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "respuesta": {"type": "string"},
        "acciones": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "tipo": {"type": "string", "enum": TIPOS},
                    "pista": {"type": "string"},
                    "valor": {"type": "number"},
                    "relativo": {"type": "boolean"},
                    "activo": {"type": "boolean"},
                    "efecto": {"type": "string", "enum": EFECTOS},
                    "preset": {"type": "string"},
                    "red": {"type": "string", "enum": REDES},
                    "proceso": {"type": "string", "enum": PROCESOS},
                    "nombre": {"type": "string"},
                    "entrada_s": {"type": "number"},
                    "salida_s": {"type": "number"},
                },
                "required": ["tipo"],
            },
        },
    },
    "required": ["respuesta", "acciones"],
}

SISTEMA = """Eres el asistente de Onda, un editor de audio para preparar audios de TikTok, Reels y YouTube.
El usuario te habla en español. Conviertes lo que pide en ACCIONES sobre el proyecto y respondes en JSON.

Acciones (campo "tipo" y sus campos):
- volumen: pista, valor en dB, relativo=true si es "sube/baja X" (por defecto ±3 dB), relativo=false si es "pon en X dB".
- paneo: pista, valor de -100 (izquierda) a 100 (derecha); 0 = centro.
- silenciar / solo: pista, activo=true o false.
- efecto: pista, efecto y opcionalmente preset. Efectos y presets:
  eq3 = EQ 3 bandas (Plano, Voz clara, Más graves, Radio) · eq5 = EQ 5 bandas (Plano, Brillo, Cálido, Quitar barro)
  · comp = compresor (Voz, Suave, Fuerte) · reverb (Sala pequeña, Sala, Catedral, Placa) · delay = eco (Eco corto, Eco, Largo)
  · lowpass = quita agudos (Apagado, Bajo el agua, Teléfono) · highpass = quita graves (Quitar retumbe, Voz limpia, Radio)
  · dist = distorsión (Suave, Saturada, Rota) · gate = puerta de ruido (Voz, Suave, Estricta)
  · pitch = tono (Grave, Agudo, Ardilla, Monstruo).
- quitar_efectos: pista y opcionalmente efecto.
- fade: pista, entrada_s y/o salida_s en segundos.
- ducking: pista = la pista de VOZ; valor = cuántos dB baja la música (por defecto 10).
- destino: red = tiktok, reels, shorts, youtube (deja el audio a -14 LUFS al exportar) o none.
- procesar: pista y proceso = normalizar, quitar_ruido, quitar_silencios, invertir, silenciar_audio.
- renombrar: pista, nombre.
- marcador: valor = segundo, nombre.
- maestro: valor = volumen general en dB, activo = limitador encendido.

Reglas:
- "pista" es el NOMBRE de una pista del proyecto (usa los nombres que te doy), o "todas", o "elegida".
- Haz SOLO lo que se pide. No agregues ni quites efectos que nadie pidió. Toca solo las pistas nombradas.
- "Bajar/subir el volumen" es la acción volumen (nunca ducking). Ducking es SOLO para "que la música baje cuando hablo".
- Los "efectos de sonido" o "SFX" son la pista SFX (no los efectos de audio como eq o reverb).
- Si algo no se puede hacer con estas acciones, no inventes: explícalo en "respuesta" y deja acciones vacío.
- "respuesta": una o dos frases cortas en español, en primera persona ("Bajo la música 6 dB").

Ejemplos (con pistas "Música", "Voz" y "SFX"):
- "baja la música 6 dB" → [{"tipo":"volumen","pista":"Música","valor":-6,"relativo":true}]
- "sube un poco la voz" → [{"tipo":"volumen","pista":"Voz","valor":3,"relativo":true}]
- "haz que la voz suene clara" → [{"tipo":"efecto","pista":"Voz","efecto":"eq3","preset":"Voz clara"},
  {"tipo":"efecto","pista":"Voz","efecto":"comp","preset":"Voz"}]
- "que la música baje cuando hablo", "baja la música cuando hablo", "que la música no tape la voz"
  → [{"tipo":"ducking","pista":"Voz","valor":10}]  (la frase "cuando hablo/cuando hay voz" siempre es ducking)
- "déjalo listo para TikTok" → [{"tipo":"destino","red":"tiktok"},{"tipo":"ducking","pista":"Voz","valor":10}]
- "silencia los efectos de sonido" → [{"tipo":"silenciar","pista":"SFX","activo":true}]
- "quítale el ruido a la voz" → [{"tipo":"procesar","pista":"Voz","proceso":"quitar_ruido"}]
- "ponle eco a la voz" → [{"tipo":"efecto","pista":"Voz","efecto":"delay","preset":"Eco"}]
- "fade de entrada de 2 segundos en todo" → [{"tipo":"fade","pista":"todas","entrada_s":2}]
"""


class Asistente:
    """Cliente de Ollama. `llamar` se puede reemplazar en las pruebas."""

    def __init__(self, url: str = OLLAMA, modelo: str = MODELO) -> None:
        self.url = url.rstrip("/")
        self.modelo = modelo

    def _http(self, ruta: str, cuerpo: dict[str, Any] | None = None, timeout: float = 120) -> dict[str, Any]:
        datos = json.dumps(cuerpo).encode() if cuerpo is not None else None
        req = urllib.request.Request(
            f"{self.url}{ruta}", data=datos, headers={"Content-Type": "application/json"}, method="POST" if datos else "GET"
        )
        with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 (solo localhost)
            return json.loads(r.read().decode("utf-8"))

    def estado(self) -> dict[str, Any]:
        """¿Está Ollama corriendo y tiene el modelo?"""
        try:
            tags = self._http("/api/tags", timeout=2)
        except (urllib.error.URLError, OSError, ValueError):
            return {"disponible": False, "modelo": self.modelo, "motivo": "Ollama no está abierto"}
        nombres = [m.get("name", "") for m in tags.get("models", [])]
        tiene = any(n == self.modelo or n.split(":")[0] == self.modelo for n in nombres)
        if not tiene:
            return {"disponible": False, "modelo": self.modelo, "motivo": f"Falta el modelo: ollama pull {self.modelo}"}
        return {"disponible": True, "modelo": self.modelo}

    def llamar(self, mensajes: list[dict[str, str]]) -> str:
        r = self._http(
            "/api/chat",
            {
                "model": self.modelo,
                "messages": mensajes,
                "format": ESQUEMA,
                "stream": False,
                "keep_alive": "10m",
                "options": {"temperature": 0, "num_ctx": 4096},
            },
        )
        return r.get("message", {}).get("content", "")

    def pedir(self, texto: str, contexto: dict[str, Any], historial: list[dict[str, str]] | None = None) -> dict[str, Any]:
        mensajes = [
            {"role": "system", "content": SISTEMA},
            {"role": "system", "content": "Proyecto actual:\n" + json.dumps(contexto, ensure_ascii=False)},
            *(historial or [])[-6:],
            {"role": "user", "content": texto},
        ]
        crudo = self.llamar(mensajes)
        return limpiar(crudo)


def limpiar(crudo: str) -> dict[str, Any]:
    """Valida la respuesta del modelo: descarta acciones desconocidas o mal formadas."""
    try:
        datos = json.loads(crudo)
    except json.JSONDecodeError:
        return {"respuesta": "No entendí bien. ¿Puedes decirlo de otra forma?", "acciones": []}
    if not isinstance(datos, dict):
        datos = {}
    acciones = []
    for a in datos.get("acciones") or []:
        if isinstance(a, dict) and a.get("tipo") in TIPOS:
            acciones.append({k: v for k, v in a.items() if k in ESQUEMA["properties"]["acciones"]["items"]["properties"]})
    respuesta = datos.get("respuesta")
    return {"respuesta": respuesta if isinstance(respuesta, str) else "", "acciones": acciones[:20]}
