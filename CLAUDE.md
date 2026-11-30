# Onda — contexto para Claude Code

Onda es un editor de audio **personal** de Benja (uso propio, no se publica para terceros).
Uso principal: preparar audios para luego hacer videos (TikTok, Reels, YouTube).
Dispositivos: **iPhone** (Safari, instalada como PWA) y **PC Windows** (Intel i7 + NVIDIA RTX).
Restricciones: **costo cero** y **sin servidor**. Todo corre en el dispositivo; el "servidor" pesado es el propio PC.

Responde y comenta el código en **español**.

**Hoja de ruta:** sigue `PLAN_MAESTRO.md` fase por fase. Fases 2 y 3 completas en el PC (ver `docs/REVISION_FASE2.md`
y `docs/REVISION_FASE3.md`; faltan pruebas manuales en el iPhone). Fases 4 y 5 completas en el PC (`docs/REVISION_FASE4.md`, `docs/REVISION_FASE5.md`). El plan maestro está
cumplido; lo que queda son las pruebas manuales en el iPhone y los pendientes anotados en cada revisión.
Benja pidió avanzar sin esperar confirmación entre fases, sin pasar del 85 % del uso semanal.
Tono: Signalsmith Stretch (MIT) en tiempo real; tempo como acción sobre el clip (cambia su largo).

## Arquitectura

```
onda/
├─ src/                 App PWA (React + Vite + TypeScript)
│  ├─ project/          Proyecto v2 (multipista) — TODO puro y con tests
│  │  ├─ model.ts       Project/Track/Clip/Effect/Marker, migración v1 → v2
│  │  ├─ ops.ts         Editar: rangos por pista, mover/recortar/dividir clips, imán, re-muestreo
│  │  ├─ schedule.ts    Qué clips suenan desde el cursor y cómo se programan sus fades
│  │  ├─ effects.ts     Catálogo de efectos (parámetros, presets) + DSP puro (distorsión, reverb, puerta)
│  │  ├─ automation.ts  Curvas de automatización: valores, eventos, edición de puntos
│  │  ├─ render.ts      Render de un rango de pista (para "Procesar")
│  │  ├─ sfx.ts         Generador de SFX por síntesis (determinista)
│  │  └─ backup.ts      Respaldo .onda.zip (fflate por partes, WAV float 32)
│  ├─ audio/
│  │  ├─ timeline.ts    Formato v1 (segmentos): solo para migrar; `newId`
│  │  ├─ sources.ts     Audios originales (una copia, dentro de su AudioBuffer) y caché de picos
│  │  ├─ graph.ts       Grafo de Web Audio: MISMA función para escuchar y exportar (renderMix);
│  │  │                 efectos, automatización y compensación de latencia
│  │  ├─ effects.ts     Efectos como nodos (y worklets: puerta en worklets/, tono con Signalsmith)
│  │  ├─ signalsmith.ts Carga Signalsmith SIN empaquetar (si Vite lo minifica, su worklet se rompe)
│  │  ├─ stretch.ts     Tempo sin cambiar el tono (render sin conexión)
│  │  ├─ engine.ts      Reproducción, mezcla en vivo, medidores, decodificar y re-muestrear
│  │  ├─ process.ts     Procesos sobre muestras (fades, ganancia, normalizar…); nunca mutan la entrada
│  │  ├─ encode.ts      Exportar WAV 16-bit y MP3 (lamejs)
│  │  ├─ worker.ts      Web Worker: exportar y procesos pesados fuera del hilo de la UI
│  │  ├─ jobs.ts        Cliente del worker (progreso, cancelar, transferir sin copia)
│  │  └─ formats.ts     Mensajes claros cuando un formato no se puede leer
│  ├─ state/
│  │  ├─ history.ts     Reducer del editor + deshacer/rehacer del proyecto (preview/commit, límite de memoria)
│  │  └─ persist.ts     IndexedDB: proyecto, audio en trozos de 4 MB, re-muestreo al abrir,
│  │                    biblioteca de SFX ("lib:", sobrevive a Nuevo), video ("video:", Blob)
│  ├─ components/      Timeline (multipista, gestos, automatización), Mixer, ClipSheet, EffectsPanel,
│  │                    SfxPanel, MarkersPanel, VideoView, StationPanel
│  ├─ station/client.ts Cliente de la Estación (fetch con targetAddressSpace: 'loopback')
│  ├─ automix/         analysis.ts (BPM, beats, Camelot, LUFS; puro, en worker), mix.ts (orden, plan, proyecto)
│  ├─ redes/           dsp.ts (true peak, limitador, ducking, ruido, silencios, grilla), presets.ts (redes, plantillas)
│  └─ App.tsx          UI y acciones de edición
├─ tests/e2e/          Pruebas e2e con Playwright (miden el audio exportado); fixtures/clip.webm
├─ docs/               Revisiones de cada fase
├─ estacion/            Estación PC (Python 3.12): FastAPI en 127.0.0.1:8765, yt-dlp, audio-separator (CUDA).
│                       Entorno, modelos y caché en C:\OndaEstacion (FUERA de OneDrive; el disco C: está casi lleno)
└─ .github/workflows/deploy.yml  Publica en GitHub Pages en cada push a main
```

### Reglas de diseño (respétalas)
1. **No destructivo.** Un `Source` nunca se modifica. Editar = crear un `Project` nuevo (inmutable).
   Procesar una selección = renderizarla, aplicar el proceso, crear un `Source` nuevo y reemplazar el rango.
   Cambios continuos (arrastrar, deslizadores) = `preview` y al soltar `commit` (un paso de deshacer).
2. **Posiciones en muestras**, no segundos. Todos los sources se decodifican a la frecuencia del `AudioContext`.
3. **Funciones puras** en `timeline.ts` y `process.ts`; cualquier operación nueva lleva test en Vitest.
4. **Pensado para iPhone primero**: botones grandes, `pointer events`, sin hover obligatorio,
   `engine.unlock()` dentro de un toque, cuidado con la memoria (≈85 MB por canción de 4 min decodificada).
5. Sin backend ni servicios pagados. Lo que el navegador no pueda hacer va a la Estación PC.

## Fases

- [x] **Fase 1 — Base**: importar audio/video, onda con zoom, seleccionar, cortar, copiar, pegar, eliminar,
      recortar, dividir, duplicar, unir archivos, deshacer/rehacer, fades, normalizar, ganancia, silenciar,
      invertir, exportar WAV/MP3, autoguardado, PWA instalable y offline.
- [x] **Fase 1R — Revisión**: compartir en iPhone, re-muestreo, limpieza de huérfanos, errores de espacio, Web Worker,
      caché de picos, mensajes de formato, ESLint/Prettier, e2e. Pendiente: prueba manual en iPhone.
- [x] **Fase 2 — Edición pro** (falta la prueba de aceptación en el iPhone): multipista (pistas con clips movibles), mezclador (volumen, paneo, mute/solo),
      efectos en tiempo real (EQ, compresor, reverb, delay, pitch/tempo, filtros, distorsión, gate),
      automatización, biblioteca de SFX + generador (whoosh, riser, impacto, glitch),
      video de referencia sincronizado, marcadores, exportar/importar proyecto como .zip.
- [x] **Fase 3 — Estación PC** (RTX 2050 4 GB: 4 stems en 18 s; Roformer lento): (`estacion/`, Python + FastAPI en localhost):
      descargar audio desde links con yt-dlp; separación con CUDA (Demucs htdemucs / htdemucs_6s,
      modelos RoFormer vía `audio-separator`): 4 stems, 6 stems, batería por piezas, voz principal vs coros.
      La app en el PC se conecta a `http://localhost:<puerto>`; en iPhone se pasan archivos por iCloud/Archivos.
- [x] **Fase 4 — Automix** (análisis propio en TS en vez de Essentia; tempo con Signalsmith):: análisis (BPM, beats/compases, tonalidad → Camelot, LUFS, secciones),
      transiciones alineadas a frases, time-stretch, EQ swap, estilos (crossfade, corte en beat, eco, sin voz),
      mix de playlist con orden automático.
- [x] **Fase 5 — Para redes**: ducking, presets de exportación (-14 LUFS para TikTok/Reels/YouTube),
      quitar ruido, ajuste a la grilla, pulido.

## Comandos
- `npm run dev` — servidor local (también accesible desde el celular en la misma red, ver la URL "Network").
- `npm test` — tests unitarios (Vitest).
- `npm run lint` — ESLint. `npm run format` — Prettier sobre `src/`.
- `npm run e2e` — prueba de humo con Playwright (compila y sirve la app en el puerto 4173).
- `npm run build` — build de producción (incluye chequeo de tipos).

## Notas iPhone
- El interruptor de silencio del iPhone puede silenciar Web Audio: si no suena, revisarlo.
- Safari puede borrar datos de sitios no usados; instalada en la pantalla de inicio está protegida,
  pero igual hay que implementar respaldo .zip (fase 2).
- Decodificar MP4/MOV para sacar el audio funciona en Safari y Chrome; WebM no en Safari.
