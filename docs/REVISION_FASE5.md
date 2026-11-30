# Revisión de la Fase 5 — Para redes y pulido

**Estado: completa en el PC. Con esto se cumple el plan maestro. Faltan las pruebas manuales en el iPhone, que se
acumulan desde la Fase 2 (ver cada revisión).**

Fecha: 30-11-2026.

## Qué incluye

- **Medidor de sonoridad** (ITU-R BS.1770-4): LUFS integrado, corto plazo máximo (ventanas de 3 s) y **pico real**
  (sobremuestreo ×4). Se calcula en el worker con "Para redes → Medir la mezcla".
- **Destino de exportación** (TikTok, Instagram Reels, YouTube Shorts, YouTube):
  - Normaliza a **−14 LUFS** y deja el **pico real ≤ −1 dBTP** con un limitador con anticipación de 5 ms.
  - Recorta a la duración del video, o a la de la plantilla, y al máximo de la red.
  - El nombre del archivo indica el destino.
- **Ducking automático**: envolvente de la voz en ventanas de 50 ms, ignora pausas cortas (respiraciones), y aplica
  ataque y relajación con intensidad ajustable. Queda como **automatización de volumen editable** en las pistas de
  música.
- **Quitar ruido**: resta espectral que aprende el ruido del 10 % más silencioso, con superposición del 75 %. Es un
  proceso no destructivo y corre en el worker.
- **Quitar silencios largos**: más de 0,7 s por debajo de −50 dBFS; deja 150 ms de aire a cada lado y junta lo que
  queda.
- **Grilla de beats para el imán**: "Detectar tempo" en una pista (usa el análisis de la Fase 4) o la deja el
  automix. Se dibuja una línea tenue por beat y una más marcada por compás.
- **Plantillas**: *Reel 30 s*, *TikTok 60 s* y *Short 45 s*, cada una con pistas de música, voz y SFX, marcadores,
  duración y destino. "+ Pista" llena la pista vacía elegida.
- **Pulido**:
  - **tutorial** breve la primera vez y **ayuda** (?) con gestos y atajos;
  - el aviso de estado (toast) se anuncia a lectores de pantalla (`role="status"`, `aria-live`);
  - el README es ahora un **manual de uso**.

## Verificación

| Chequeo | Resultado |
|---|---|
| `npm run lint`, `npm run build` | ✅ |
| Tests unitarios | ✅ 141. Nuevos: pico real (seno a fs/4 desfasado: +3 dB sobre el pico de muestra), limitador, normalización a −14 LUFS con pico real ≤ −1 dBTP, ducking (tramo y respiraciones), quitar ruido (−8 dB o más de ruido con la señal casi intacta), silencios largos, grilla, presets y plantillas |
| e2e | ✅ 22 escenarios. Nuevos: tutorial y ayuda; **plantilla Reel 30 s → música y voz → ducking → exportar para Reels: dura 30 s, entre −15 y −13 LUFS, pico ≤ −0,9 dBFS**; curva de ducking −12 dB durante la voz; quitar silencios (4 s → 2,3 s) y ruido; detectar tempo (±0,2 BPM con 10 s de audio) |
| Rendimiento, 10 min de audio | ✅ tarea más larga: importar 94 ms · fade 99 ms · MP3 52 ms · zoom 0 ms |
| Estación (pytest) | ✅ 18 tests (sin cambios en esta fase) |

## Cambios respecto del plan

- **Reducción de ruido**: se implementó la **puerta espectral** que el plan daba como alternativa, en vez de RNNoise.
  RNNoise suma WASM y está pensado para voz a 48 kHz en tiempo real; la resta espectral sirve para cualquier audio y
  tiene tests.
- **El medidor de sonoridad funciona bajo pedido**, no en tiempo real mientras suena. Medir en vivo y a la vez el pico
  real con sobremuestreo cargaría el iPhone; los medidores de pico por pista siguen en vivo.

## Pruebas manuales (Benja)

- [ ] Plantilla Reel 30 s en el iPhone: música y voz, ducking, exportar para Reels, subir un Reel de prueba y
      comparar el volumen con otros.
- [ ] Quitar ruido en una grabación de voz con ruido de ventilador o calle.
- [ ] Quitar silencios en una grabación hablada con pausas.
- [ ] Detectar tempo de una canción real y pegar SFX a los beats con el imán.

## Pendientes generales (de todas las fases)

- Pruebas manuales en el iPhone (Fases 2–5): gestos, tono y tempo, video MOV, respaldo, OneDrive, memoria.
- Conexión desde la app publicada a la Estación en Chrome (permiso de red local).
- Ideas fuera del plan, si se necesitan: mover varios clips a la vez, medidor LUFS en vivo, análisis más preciso en la
  Estación (librosa).

## Después del plan: automix "Sin voz (stems)"

- Estilo de transición nuevo. Antes de crear el mix, la Estación separa cada canción que sale en una transición "sin
  voz" (modo 4 stems rápido, ~18 s por canción de 4 min) y la app suma batería, bajo y otros en una **versión
  instrumental**. No se baja el stem de voz.
- Un compás antes de la transición, el clip de la canción que sale **sigue con su instrumental en la misma muestra**
  (fundido cruzado de ~5 ms) y luego sale como en el intercambio de graves. Nunca suenan dos voces a la vez.
- El instrumental se ajusta de tempo igual que la canción, y queda guardado para regenerar sin volver a separar.
- **Sin la Estación** (o en el iPhone): la transición se arma igual, bajando 12 dB los medios del EQ de la canción que
  sale; la transición lo avisa.
- Verificación: 3 tests unitarios nuevos (corte alineado, alternativa con EQ, suma de stems) y un e2e con la Estación
  simulada (separa solo la canción que sale, en modo rápido, sin bajar la voz; clip instrumental contiguo).
- [ ] Prueba manual: mix de 2–3 canciones reales con voz y la Estación abierta; escuchar que la voz de la que sale se
  va un compás antes de la transición.

## Después del plan: onda más grande, pestañas de stems y guía

- **Onda más grande**: pistas de 120 px por defecto (antes 68) y botón **↕** para Normal / Grande / Enorme (68 / 120 /
  200 px). **≋ ×1 / ×2 / ×4** amplía la onda verticalmente sin cambiar el volumen. Ambos se guardan en
  `localStorage` (`onda.altura`, `onda.ampliar`).
- **Pestañas de stems**: si hay pistas agrupadas (stems), aparece una barra "Todas · Voz · Batería…". Una pestaña
  muestra solo esa pista, de al menos 240 px; la edición funciona igual (el carril se traduce a la pista visible).
- **Guía (?)**: temas Empezar, Ver la onda, Editar, Mezclar y efectos, Estación y stems (con los 5 modos), Automix (con
  los 5 estilos), Para redes, Atajos y Si algo falla. La bienvenida tiene "Ver la guía completa".
- Verificación: e2e de pestañas (solo la pista elegida, ≥ 240 px; "Todas" vuelve), de altura (se recuerda) y de la
  guía. El e2e del automix ahora espera el autoguardado en vez de un tiempo fijo.
- [ ] Prueba manual en el iPhone: ¿la altura Grande se ve bien? ¿Las pestañas se pueden tocar con comodidad?

## Después del plan: asistente de IA en el PC

- **Ollama 0.40.19** instalado en el PC con el modelo **qwen2.5:3b** (1,9 GB, en la GPU). La Estación (v0.2.0) expone
  `POST /asistente` y `/salud` informa si está listo. La salida del modelo está forzada a JSON con un esquema y se
  valida dos veces (Estación y app).
- **Panel "✨ Asistente de IA"**: escribir o dictar (🎤, reconocimiento del navegador), con ejemplos tocables. Las
  acciones se aplican en `src/asistente/acciones.ts` (puro): volumen, paneo, mute/solo, efectos con preset, quitar
  efectos, fades, ducking, destino, procesar (normalizar, quitar ruido o silencios, invertir, silenciar), renombrar,
  marcador y maestro. Todo queda como **un solo paso de deshacer**; lo que no se pudo se muestra con ⚠.
- Ajuste del prompt con ejemplos: de 9 órdenes de prueba, sin ejemplos acertó 4; con ejemplos, 8 (falló "baja la
  música cuando hablo"). Con las variantes de ducking, 4 órdenes de control salieron bien (incluida esa). Cada orden
  tarda 1–3 s (hasta ~8 s la primera, mientras carga el modelo).
- Verificación: 7 tests unitarios de acciones, 4 de pytest del endpoint (falso Ollama), 2 e2e (orden → proyecto →
  deshacer; sin Estación).
- [ ] Prueba manual: abrir la app publicada en Chrome con la Estación abierta, pedir 3–4 cosas reales y deshacer.
- Límite conocido: el modelo de 3B a veces interpreta de más; si pasa, reformular la orden o deshacer.

