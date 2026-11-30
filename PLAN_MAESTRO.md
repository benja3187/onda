# Plan maestro de Onda

Este documento es la hoja de ruta para Claude Code. Complementa `CLAUDE.md` (contexto y reglas) y se
sigue **fase por fase**, de arriba hacia abajo. Cada fase termina con una **revisión** antes de pasar a la siguiente.

---

## 0. Cómo trabajar (reglas para Claude Code)

1. **Una fase a la vez.** No adelantes trabajo de fases futuras salvo que una tarea lo exija.
2. **Planifica antes de codificar.** Al iniciar una fase, lee este archivo y `CLAUDE.md`, propone un plan corto
   (archivos a crear o cambiar, riesgos) y espera el "ok" de Benja antes de escribir código.
3. **Commits pequeños**, uno por tarea, con mensaje en español (`fase2: mezclador con volumen y paneo`).
4. **Siempre verde:** después de cada tarea, `npm test` y `npm run build` deben pasar.
5. **Tests obligatorios** para toda lógica pura (línea de tiempo, procesos, análisis, planificador de automix).
6. **iPhone primero:** cada pantalla nueva debe usarse con el dedo en una pantalla de 390 px de ancho.
7. **Costo cero:** nada de servicios pagados ni backends en la nube. Lo pesado va a la Estación PC (fase 3).
8. **No rompas proyectos guardados:** si cambia el formato del proyecto, escribe una migración y su test.
9. **Al cerrar cada fase:** marca la fase en `CLAUDE.md`, actualiza el README si cambió el uso y escribe
   `docs/REVISION_FASE<N>.md` con lo revisado, lo corregido y lo pendiente.
10. Si algo de este plan resulta técnicamente mal planteado o hay una alternativa claramente mejor,
    **dilo y propónla antes de implementarla**. No sigas el plan a ciegas.
11. Las bibliotecas y modelos de IA cambian seguido: **verifica la documentación actual** antes de usar
    nombres de modelos, versiones o APIs mencionados aquí.

### Prompts para pegar en Claude Code

- Revisar la fase 1: `Lee PLAN_MAESTRO.md y CLAUDE.md. Ejecuta la sección "Fase 1R — Revisión de la fase 1".`
- Empezar una fase: `Lee PLAN_MAESTRO.md y CLAUDE.md. Propón el plan para la Fase <N> y espera mi ok.`
- Revisar una fase: `Ejecuta la revisión de la Fase <N> según PLAN_MAESTRO.md.`

### Checklist de revisión estándar (se usa al final de cada fase)

**Automática**
- [ ] `npm ci && npm test && npm run build` sin errores ni advertencias de TypeScript.
- [ ] Prueba de humo con Playwright: abrir la app, importar un WAV de prueba, ejecutar las funciones de la fase
      y exportar. Sin errores en la consola.
- [ ] Revisión de código: reglas de `CLAUDE.md` (no destructivo, funciones puras, muestras en vez de segundos).
- [ ] Rendimiento: con un audio de 10 minutos, la interfaz no se congela más de 200 ms en ninguna acción común.
- [ ] Memoria: no quedan copias de audio sin usar (sources huérfanos, buffers en caché, URLs de blobs sin liberar).

**Manual (Benja), con la lista concreta que Claude Code debe entregar**
- [ ] PC (Chrome o Edge): cada función nueva, con mouse y con teclado.
- [ ] iPhone (Safari, instalada en la pantalla de inicio): cada función nueva, con el dedo; exportar y guardar en Archivos.
- [ ] Cerrar y reabrir la app: el proyecto sigue ahí.

---

## Fase 1 — Base ✅ (entregada)

**Incluye:** importar audio o video, forma de onda con zoom y desplazamiento, cursor y selección táctil,
cortar, copiar, pegar, eliminar, recortar, dividir, duplicar, unir archivos, deshacer y rehacer (200 pasos),
fade in/out, normalizar, ±3 dB, silenciar, invertir, exportar WAV/MP3, autoguardado en IndexedDB,
PWA instalable y offline, atajos de teclado y despliegue automático a GitHub Pages.

**Ya verificado:** 8 tests de la línea de tiempo; build OK; prueba de humo en Chromium con pantalla de celular
(importar → seleccionar → cortar → pegar → deshacer → fade → exportar WAV y MP3 → reproducir → recargar).

---

## Fase 1R — Revisión de la fase 1 (lo primero que hace Claude Code)

Objetivo: dejar la base sólida antes de construir encima. Ejecuta el checklist estándar y además revisa
y corrige estos **riesgos conocidos**:

1. **Compartir en iPhone (prioridad alta).** `navigator.share()` exige un toque reciente del usuario. Como se llama
   después de codificar (await), Safari puede rechazarlo. Solución: al terminar la exportación, mostrar un botón
   "Guardar / Compartir" que el usuario toque para llamar a `share()`.
2. **Frecuencia de muestreo distinta al reabrir.** El iPhone puede usar 48 kHz y otro día 44.1 kHz, o el proyecto
   puede abrirse en otro dispositivo. Si `doc.sampleRate !== engine.sampleRate`, hay que re-muestrear los sources
   al cargar (con `OfflineAudioContext`). Agregar test.
3. **Sources huérfanos.** Cada proceso crea un source nuevo y todos se guardan en IndexedDB para siempre.
   Al guardar, eliminar de IndexedDB los sources que no usa la lista actual ni el historial de deshacer.
   Al recargar, limpiar los que no usa el proyecto. Liberar también la caché de `AudioBuffer` del motor.
4. **Errores de espacio.** Capturar `QuotaExceededError` y mostrar un mensaje claro con el espacio usado
   (`navigator.storage.estimate()`).
5. **Congelamiento con audios largos.** Mover la codificación WAV/MP3 y los procesos pesados a un **Web Worker**.
   Mostrar progreso real y permitir cancelar.
6. **Forma de onda.** Con zoom lejano, el muestreo con salto puede perder picos. Implementar una caché de picos
   por source (niveles tipo mipmap, por ejemplo cada 256, 1024 y 4096 muestras) para dibujar rápido y exacto.
7. **Decodificación en Safari.** Probar M4A, MP3, WAV, MP4 y MOV. WebM y Opus pueden fallar en iOS: mostrar
   un mensaje específico por formato.
8. **Audio del iPhone.** Documentar en la app (aviso único) que el interruptor de silencio puede apagar el sonido.
   Probar que `engine.unlock()` funciona en el primer toque.
9. **Calidad de código.** Agregar ESLint + Prettier con una configuración mínima y un script `npm run lint`.
   Agregar tests para `process.ts` (fades, normalizar, invertir) y para la cabecera WAV de `encode.ts`.
10. **Prueba de humo automatizada.** Guardar el script de Playwright en `tests/e2e/` con un WAV generado
    por el propio test, y un script `npm run e2e`.

**Entrega:** `docs/REVISION_FASE1.md` + commits con las correcciones + lista de pruebas manuales para el iPhone.

---

## Fase 2 — Edición pro (multipista, efectos, SFX, video)

### 2.1 Modelo multipista (base de todo lo demás)
- Nuevo formato de proyecto, versión 2:
  ```
  Project { version: 2, name, sampleRate, tracks: Track[], markers: Marker[], video?: VideoRef }
  Track   { id, name, kind: 'audio'|'sfx'|'stem', gain, pan, mute, solo, effects: Effect[], clips: Clip[] }
  Clip    { id, sourceId, srcStart, srcEnd, position, gain, fadeIn, fadeOut, fadeCurve }
  Effect  { id, type, params, bypass }
  ```
- Migración: un proyecto v1 se convierte en una pista con sus segmentos como clips consecutivos (con test).
- Las operaciones de la fase 1 pasan a funcionar sobre la pista o el clip seleccionado.
- Deshacer y rehacer sobre el proyecto completo (sigue siendo barato porque no copia audio).

### 2.2 Interfaz multipista
- Pistas apiladas con clips que se pueden mover (arrastrar), recortar desde los bordes y dividir.
- Ajuste magnético opcional a otros clips, marcadores y cursor.
- En el iPhone: mantener presionado para seleccionar un clip y un panel inferior con sus acciones.

### 2.3 Mezclador
- Por pista: volumen, paneo, mute, solo y medidor de nivel. Volumen maestro con limitador final.

### 2.4 Efectos (en tiempo real y en la exportación)
- Un mismo grafo de nodos sirve para escuchar (`AudioContext`) y para exportar (`OfflineAudioContext`):
  lo que suena es exactamente lo que se exporta.
- Efectos: EQ de 3 y 5 bandas, compresor, reverb (convolución con impulsos generados), delay, filtros
  pasa bajos y pasa altos con barrido, distorsión, noise gate y cambio de tono y tempo por separado
  (evaluar SoundTouchJS frente a Rubber Band compilado a WebAssembly).
- Presets por efecto. Bypass por efecto.

### 2.5 Automatización
- Curvas de volumen, paneo y cualquier parámetro de efecto, con puntos editables en la pista.

### 2.6 Efectos de sonido (SFX)
- Biblioteca local: importar SFX, etiquetarlos, buscarlos y arrastrarlos a una pista.
- Generador integrado (síntesis con Web Audio): whoosh, riser, impacto, glitch, pop, swoosh y beep de censura,
  con parámetros (duración, tono, intensidad). Se guardan como sources normales.
- Enlaces en la ayuda a bibliotecas gratuitas (Freesound, Pixabay) para descargarlos a mano.

### 2.7 Video de referencia
- Importar un video: se extrae su audio como pista y el video se muestra arriba, silenciado y sincronizado
  con el transporte (play, pausa, saltos y arrastre del cursor). La duración del video se marca en la línea de tiempo.

### 2.8 Marcadores y respaldo
- Marcadores con nombre. Saltar entre ellos.
- Exportar e importar el proyecto completo como `.onda.zip` (con fflate), para pasarlo entre el iPhone y el PC.

**Criterios de aceptación:** en el iPhone, armar un audio de 30 s con música, voz y 3 SFX, con efectos y
automatización, sincronizado con un video y exportado, sin trabas. Un proyecto de la fase 1 abre sin perder nada.
**Cierre:** checklist estándar + `docs/REVISION_FASE2.md`.

---

## Fase 3 — Estación PC (descargas y separación de stems)

### 3.1 Servidor local (`estacion/`)
- Python 3.11, entorno virtual, PyTorch con CUDA (RTX), FastAPI + Uvicorn en `127.0.0.1:8765`.
- `iniciar_estacion.bat` que activa el entorno y levanta el servidor. `instalar.bat` para la primera vez.
- CORS permitido solo para `http://localhost:5173` y `https://<usuario>.github.io`. Incluir la cabecera
  `Access-Control-Allow-Private-Network: true` (Chrome la exige cuando una página https llama a localhost).
- Trabajos en cola con progreso: `POST /trabajos` → `GET /trabajos/{id}` → `GET /archivos/{id}`.
- `GET /salud` devuelve la versión, si hay GPU y los modelos instalados.

### 3.2 Descargas
- `POST /descargar { url }` con yt-dlp: mejor audio disponible, convertido a WAV con FFmpeg. Devuelve
  título, duración y miniatura. Soportar YouTube, TikTok, Instagram y lo que soporte yt-dlp.
- Actualizar yt-dlp desde la propia app (botón "Actualizar descargador"), porque las páginas cambian seguido.

### 3.3 Separación (con CUDA)
- 4 stems: voz, batería, bajo y otros (Demucs `htdemucs_ft` o el mejor modelo RoFormer vigente).
- 6 stems: suma guitarra y piano (`htdemucs_6s`).
- Batería por piezas: bombo, caja, hi-hat, toms y platillos (modelo de separación de batería vigente).
- Voz principal frente a coros (modelo "karaoke" o de voz principal vigente).
- Usar la biblioteca `audio-separator` si simplifica la gestión de modelos. Verificar nombres de modelos al implementar.
- Caché: si la misma canción ya se separó con ese modelo, devolver el resultado guardado.

### 3.4 Integración con la app
- Panel "Estación" en la app: indicador de conexión, pegar un link para descargar y separar el clip seleccionado
  eligiendo el modo. Los resultados entran como pistas `stem` agrupadas.
- En el iPhone (sin conexión directa al PC): la estación guarda los resultados en una carpeta de iCloud Drive
  configurable, y la app los importa desde Archivos con un solo toque (importación múltiple).

**Criterios de aceptación:** pegar un link en el PC y tener el audio en una pista en menos de 1 minuto;
separar una canción de 4 minutos en 4 stems en menos de 1 minuto con la RTX.
**Cierre:** checklist estándar + pruebas con pytest para la API + `docs/REVISION_FASE3.md`.

---

## Fase 4 — Automix

### 4.1 Análisis (Web Worker; con la Estación opcional para mayor precisión)
- BPM, posición de beats y compases (downbeats), tonalidad convertida a la rueda Camelot, sonoridad (LUFS)
  y secciones (intro, estrofa, coro, outro), con curva de energía.
- Base en el navegador con Essentia.js; la Estación puede ofrecer un análisis más preciso si está disponible.
- Guardar el análisis por source (no recalcular).

### 4.2 Planificador de transiciones (lógica pura, con tests)
- Entrada: análisis de la canción A y la B. Salida: plan de transición (punto de salida, punto de entrada,
  duración en compases, ajuste de tempo, estilo y curvas).
- Reglas: alinear con frases de 8 o 16 compases, evitar pisar voces, compatibilidad de tonalidad (Camelot ±1),
  diferencia de tempo máxima configurable.
- Estilos: crossfade, EQ swap (intercambio de graves), corte en el beat, salida con eco y, si hay stems,
  transición sin voz (baja la voz de A mientras entra la batería de B).
- Tests con pistas sintéticas (clics a BPM conocidos) para verificar la alineación.

### 4.3 Ejecución e interfaz
- Ajuste de tempo con Rubber Band o SoundTouch. El automix crea clips y automatizaciones normales en el proyecto,
  así todo queda editable a mano.
- Mix de playlist: cargar varias canciones, orden automático por tonalidad, BPM y energía (editable),
  escuchar cada transición por separado y regenerarla con otro estilo.

**Criterios de aceptación:** un mix de 5 canciones con transiciones que caen en el beat, generado en
menos de 30 s en el PC, y cada transición editable.
**Cierre:** checklist estándar + `docs/REVISION_FASE4.md`.

---

## Fase 5 — Para redes y pulido

- Medidor de sonoridad (LUFS integrado y de corto plazo, y true peak) según ITU-R BS.1770.
- Presets de exportación: TikTok, Reels, YouTube y Shorts (alrededor de -14 LUFS, pico máximo de -1 dBTP),
  con recorte automático a la duración del video.
- Ducking automático: la música baja cuando hay voz (sidechain por envolvente), con intensidad ajustable.
- Reducción de ruido (RNNoise en WebAssembly o puerta espectral) y quitar silencios largos.
- Ajuste magnético a la grilla de beats (usa el análisis de la fase 4).
- Plantillas de proyecto (por ejemplo "Reel 30 s: música + voz + SFX").
- Pulido: tutorial breve al primer uso, ayuda con atajos, rendimiento final y accesibilidad básica.

**Cierre:** checklist estándar completo + `docs/REVISION_FASE5.md` + README actualizado como manual de uso.

---

## Resumen de entregables por fase

| Fase | Entregable | Revisión |
|---|---|---|
| 1 | Editor base (entregado) | Fase 1R: 10 riesgos conocidos + checklist |
| 2 | Multipista, mezclador, efectos, SFX, video, respaldo .zip | Checklist + migración v1→v2 |
| 3 | Estación PC: descargas y stems con CUDA | Checklist + pytest |
| 4 | Análisis y automix | Checklist + tests con pistas sintéticas |
| 5 | LUFS, presets para redes, ducking, pulido | Checklist completo |
