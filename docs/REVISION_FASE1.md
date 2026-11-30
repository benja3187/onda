# Revisión de la Fase 1 (Fase 1R)

Fecha: 30-11-2026. Hecho por Claude Code siguiendo `PLAN_MAESTRO.md`.

## Resultado de la revisión automática

| Chequeo | Resultado |
|---|---|
| `npm ci && npm run lint && npm test && npm run build` | ✅ sin errores ni advertencias de TypeScript/ESLint |
| Tests unitarios (Vitest) | ✅ 35 tests: línea de tiempo, procesos, cabecera WAV, limpieza de sources, caché de picos, mensajes de formato |
| Prueba de humo (`npm run e2e`, Playwright + Chromium, pantalla de 390 px) | ✅ 3 escenarios, sin errores en consola |
| Rendimiento con audio de 10 min | ✅ tarea más larga del hilo principal: importar 95 ms · fade 115 ms · MP3 60 ms · zoom 0 ms (objetivo < 200 ms) |
| Reglas de `CLAUDE.md` | ✅ no destructivo (los sources no se modifican; el re-muestreo crea los datos convertidos al abrir), funciones puras con tests, posiciones en muestras |

Medidas en el PC (Chromium). En el iPhone serán más lentas: ver la lista manual.

## Riesgos conocidos: qué se hizo

1. **Compartir en iPhone** ✅. Al terminar de exportar en iPhone/iPad aparece un panel con **Guardar / Compartir**.
   `navigator.share()` se llama dentro de ese toque. Si cierras el menú, el panel queda abierto para reintentar. También hay **Descargar**.
2. **Frecuencia distinta al reabrir** ✅. Si el proyecto se guardó a otra frecuencia, los sources se re-muestrean con
   `OfflineAudioContext`, los segmentos se reescalan (`rescaleSegments`, con tests) y se vuelve a guardar convertido.
   Aparece el aviso "Proyecto convertido de 44,1 kHz a 48 kHz". Está probado en e2e.
3. **Sources huérfanos** ✅. Se conserva solo lo que usan la lista actual, deshacer/rehacer y el portapapeles. El resto
   se libera de la memoria, de la caché de `AudioBuffer` del motor, de la caché de picos y de IndexedDB. Al abrir se borra
   lo que no usa el proyecto, porque el historial no se guarda.
4. **Errores de espacio** ✅. Se detecta `QuotaExceededError` (y la variante de Safari) y se muestra un mensaje con el espacio
   usado (`navigator.storage.estimate()`).
5. **Congelamiento** ✅. WAV, MP3 y los procesos de más de 10 s corren en un **Web Worker**. Hay progreso real y **Cancelar**,
   y la interfaz queda bloqueada mientras tanto para que no edites un estado viejo.
6. **Forma de onda** ✅. Hay una caché de picos por source en niveles de 256, 1024 y 4096 muestras, y el resultado es exacto
   a cualquier zoom: un test comprueba que un pico aislado ya no se pierde. Construirla toma unos 90 ms por cada 10 min de
   audio, una vez por source, y después cada dibujo toma 1–2 ms.
7. **Decodificación** ✅ (falta probar en el iPhone). Hay mensajes específicos para WebM, Opus y OGG en iPhone, para video
   sin audio y un mensaje genérico. Si importas varios archivos y uno falla, los demás se importan igual.
8. **Audio del iPhone** ✅ (falta probar en el iPhone). Aparece un aviso único sobre el interruptor de silencio, y
   `engine.unlock()` se intenta en el primer toque o tecla de cualquier parte de la app.
9. **Calidad de código** ✅. Hay ESLint y Prettier mínimos (`npm run lint` y `npm run format`), con tests de `process.ts`
   y de la cabecera WAV. El lint también corre en GitHub Actions antes de publicar.
10. **Prueba de humo** ✅. Está en `tests/e2e/smoke.spec.ts`, con WAV generados por el propio test, y corre con `npm run e2e`.

## Corregido además (encontrado durante la revisión)

- **Audios largos no se guardaban.** Chromium rechaza registros de IndexedDB de más de ~133 MB, y una canción de 10 min
  estéreo pesa 230 MB. Ahora cada source se guarda en **trozos de 4 MB por canal**. También desaparece el congelamiento de
  ~2 s que causaba copiar el registro entero. Los proyectos guardados con el formato anterior se siguen leyendo.
- Los autoguardados ahora van **en fila**: dos guardados nunca se cruzan.
- Exportar ya no falla en silencio: los errores muestran un mensaje.
- Ya no se pierde un source recién creado mientras se importan varios archivos, porque la limpieza solo borra lo que ya
  apareció en el estado.

## Pendiente (no se hizo en la 1R)

- **Memoria del historial.** Cada proceso aplicado a TODO el audio crea un source nuevo, de unos 85 MB por canción de 4 min,
  y deshacer los mantiene vivos, hasta 200 pasos. Con varios procesos seguidos, el iPhone puede quedarse sin memoria.
  Propuesta para la fase 2 (o antes, si molesta): un presupuesto de memoria que descarte los pasos de deshacer más antiguos
  cuando el audio retenido pase de unos 600 MB.
- **Copia doble en el motor.** El motor guarda un `AudioBuffer` por cada source que suena, así que el audio queda dos veces
  en memoria. Se resuelve mejor al rehacer el motor en la fase 2 (multipista).
- **`npm audit`** reporta vulnerabilidades en herramientas de desarrollo (Vite/esbuild 5.x). No afectan a la app publicada.
  Se actualizan con un salto de versión mayor de Vite, que conviene hacer aparte.
- La prueba e2e no corre en GitHub Actions, para no descargar Chromium en cada publicación. Se corre a mano con `npm run e2e`.
- **Identidad de git.** Los commits están hechos con `Benja <benja@localhost>`. Antes del primer `git push`, configura tu
  correo (ver el README) si quieres que aparezcan con tu cuenta de GitHub.

## Pruebas manuales (Benja)

### PC (Chrome o Edge), con mouse y teclado
- [ ] `npm run dev`, abrir `http://localhost:5173/onda/`, importar un MP3 y un MP4.
- [ ] Seleccionar arrastrando, Ctrl+X / Ctrl+V / Ctrl+Z / Ctrl+Y, Supr, S (dividir), Ctrl+D, Espacio.
- [ ] Con zoom lejano, la onda muestra los golpes fuertes (picos) igual que con zoom cercano.
- [ ] Aplicar Normalizar a una canción completa: aparece el progreso, **Cancelar** funciona y la app no se congela.
- [ ] Exportar WAV y MP3 (canción completa): progreso, descarga y el archivo suena bien.
- [ ] Cerrar la pestaña y reabrir: el proyecto sigue ahí.
- [ ] Arrastrar un `.webm` desde el PC: debe importarse (en PC sí funciona).

### iPhone (Safari, instalada en la pantalla de inicio)
- [ ] Primera vez con audio: aparece el aviso del interruptor de silencio (solo una vez).
- [ ] El primer toque en **Reproducir** suena (con el interruptor de silencio apagado).
- [ ] Importar M4A, MP3, WAV, MP4 y MOV desde Archivos o Fotos.
- [ ] Importar un `.webm` o `.opus`: aparece el mensaje "El iPhone no puede leer…".
- [ ] Seleccionar con el dedo, cortar, pegar, deshacer, fade y normalizar.
- [ ] Exportar MP3 → **Guardar / Compartir** → "Guardar en Archivos" → el archivo aparece y suena.
- [ ] Exportar WAV de una canción completa (3–5 min): ¿cuánto tarda? ¿La app sigue respondiendo?
- [ ] Aplicar 4–5 procesos seguidos a una canción completa: ¿la app se cierra sola? (prueba la memoria del historial).
- [ ] Cerrar la app (deslizar hacia arriba) y reabrir: el proyecto sigue ahí.
- [ ] Opcional: abrir el mismo proyecto con AirPods conectados o desconectados (puede cambiar la frecuencia): no debe
      sonar más agudo ni más grave.
