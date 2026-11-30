# Revisión de la Fase 2 — Edición pro

**Estado: completa en el PC (3 bloques publicados). Falta la prueba manual en el iPhone, con el criterio de aceptación
de abajo.**

## Checklist estándar de cierre

| Chequeo | Resultado |
|---|---|
| `npm ci && npm run lint && npm test && npm run build` | ✅ sin errores ni advertencias; **105 tests unitarios** |
| Prueba de humo `npm run e2e` (Chromium, 390 px) | ✅ **15 escenarios** sin errores en consola: edición, multipista, mezcla, efectos, tono, tempo, automatización, SFX, marcadores, video, respaldo, migración v1, re-muestreo y audio largo |
| Revisión de código (reglas de `CLAUDE.md`) | ✅ el proyecto es inmutable (no destructivo); los sources nunca se modifican; todo lo puro (`src/project/*`) tiene tests; posiciones en muestras |
| Rendimiento, 10 min de audio | ✅/⚠️ tarea más larga 140–220 ms según la corrida (importar y procesar); exportar MP3 < 200 ms; zoom 0 ms. Está en el límite del objetivo de 200 ms |
| Memoria | ✅ una sola copia de cada audio; límite de memoria para deshacer; se borran del dispositivo los audios y videos que nadie usa (ni el proyecto, ni el historial, ni la biblioteca) |

## Criterio de aceptación (Benja, en el iPhone)

> Armar un audio de 30 s con música, voz y 3 SFX, con efectos y automatización, sincronizado con un video y exportado,
> sin trabas. Un proyecto de la fase 1 abre sin perder nada.

- [ ] 🎬 Empezar con un video grabado con el iPhone (MOV): su audio queda en una pista y el video arriba.
- [ ] + Pista: música y voz.
- [ ] 3 SFX en el cursor (generados o de la biblioteca); quedan en la pista "SFX".
- [ ] Efectos: EQ "Voz clara" + Compresor "Voz" en la voz; Reverb en la música.
- [ ] Automatización: bajar la música cuando habla la voz.
- [ ] Reproducir: el video va sincronizado con el audio (también al tocar Inicio o mover el cursor).
- [ ] Exportar MP3 → Guardar en Archivos → subirlo al editor de video: coincide con el video.
- [ ] 📦 Guardar respaldo → abrirlo en el PC (📂 Abrir respaldo): todo igual.


La fase se entrega en 3 bloques. Cada bloque se publica y se prueba en el iPhone antes de seguir.
El más reciente va primero.

## Bloque C — SFX, video, marcadores y respaldo (2.6, 2.7, 2.8) ✅ publicado

Fecha: 30-11-2026.

### Qué incluye

- **Generador de SFX** (`src/project/sfx.ts`, JS puro y determinista): whoosh, riser, impacto, glitch, pop, swoosh y
  beep de censura, con duración, tono, intensidad y "🎲 Variar" (otra semilla). "Al cursor" lo pone en una pista
  **SFX** (la crea si no existe) y queda seleccionado para ajustarlo.
- **Biblioteca de SFX** en el dispositivo:
  - Importar archivos, guardar lo generado, buscar por nombre o etiqueta (sin importar tildes) y escuchar.
  - Agregar al cursor y quitar.
  - **No se borra con "Nuevo"**: es de todos los proyectos.
  - Hay enlaces a Freesound y Pixabay para descargar sonidos a mano.
- **Marcadores**: ◆ (o la tecla M) agrega uno en el cursor. ◀◆ / ◆▶ (o `[` `]`) saltan entre ellos. El panel permite
  renombrar, saltar y quitar. Se dibujan en la línea de tiempo y el imán los usa.
- **Video de referencia**:
  - Su audio va a una pista nueva y el video se muestra arriba, silenciado.
  - Queda sincronizado con play, pausa, saltos y cursor; se corrige si se desvía más de 80 ms.
  - La línea de tiempo marca el **fin del video**.
  - Se guarda como archivo en el dispositivo, sin decodificarlo, así no ocupa memoria.
  - Un video sin sonido también sirve.
- **Respaldo `.onda.zip`** (fflate, por partes): proyecto, audios como WAV de 32 bits flotante (sin pérdida) y el video.
  - En el iPhone se guarda con el menú Compartir.
  - Al abrirlo reemplaza el proyecto actual y re-muestrea si el otro dispositivo usaba otra frecuencia.
  - Un archivo que no es de Onda muestra "Este archivo no es un respaldo de Onda".

### Verificación automática

- Tests unitarios:
  - cada tipo de SFX tiene el largo correcto, suena, no da NaN y su pico sigue la intensidad;
  - el beep es de 1 kHz y a +12 st pasa a 2 kHz;
  - mismo resultado con la misma semilla;
  - marcadores;
  - WAV flotante de ida y vuelta exacto;
  - respaldo con video de ida y vuelta, leído en trozos arbitrarios.
- e2e:
  - el SFX suena justo en el cursor y no antes;
  - la biblioteca sobrevive a "Nuevo";
  - marcadores con teclado y recarga;
  - el video avanza al reproducir y vuelve al cursor;
  - el respaldo se abre con 2 pistas, marcador, reverb y video, y su mezcla tiene el mismo largo y nivel que antes.
- El video de prueba es WebM (VP9 + Opus, `tests/e2e/fixtures/clip.webm`): el Chromium de Playwright no trae H.264/AAC.
  **MP4/MOV hay que probarlos en el iPhone.**

### Limitaciones conocidas

- El respaldo se arma entero en memoria antes de guardarlo (unos 230 MB por cada 10 min de audio estéreo, más el
  video). En el iPhone, un proyecto muy largo con video podría no alcanzar.
- La biblioteca no va dentro del respaldo (es del dispositivo, no del proyecto).
- Los SFX de la biblioteca se agregan con "＋ al cursor"; no se pueden arrastrar a la pista.

## Bloque B — Efectos y automatización (2.4, 2.5) ✅ publicado

Fecha: 30-11-2026.

### Qué incluye

- **Efectos por pista**, en orden, con presets, omitir (⏻), subir/bajar y quitar:
  - EQ de 3 y 5 bandas, filtros pasa bajos y pasa altos, compresor (compensa la ganancia automática del nodo), reverb,
    delay y distorsión. Todos con nodos nativos de Web Audio.
  - La reverb usa impulsos generados con una semilla fija, así que suena igual al escuchar y al exportar.
  - El delay tiene repeticiones con filtro de tono.
  - La distorsión es tanh con sobremuestreo 4x.
  - **Puerta de ruido**: AudioWorklet propio. Su lógica (`GateDSP`) es pura y tiene tests.
  - **Tono (pitch)** en tiempo real con **Signalsmith Stretch** (MIT, WASM), con opción de conservar el timbre.
- **Compensación de latencia**: el tono agrega ~120 ms. Las demás pistas se retrasan lo mismo, el cabezal también, y al
  exportar se descuenta. Lo comprueba un e2e: un tono a +12 st empieza a sonar en < 80 ms y dura lo mismo.
- **Cola al exportar**: con reverb o delay, la exportación hasta el final deja sonar hasta 4 s extra y corta el silencio
  que sobre.
- **Tempo del clip sin cambiar el tono** (panel del clip, 50–200 %). Crea un audio nuevo (no destructivo) y el clip
  cambia de largo. Se hace como acción y no como efecto en vivo porque cambia la duración, como se propuso en el plan.
- **Automatización** de volumen, paneo y de los parámetros marcados como automatizables (frecuencias, ganancias,
  mezcla, tiempo de delay…):
  - En la pista: botón 〽 o 〽 junto a un parámetro del efecto.
  - Tocar agrega un punto, arrastrar lo mueve y mantener presionado lo borra.
  - Las frecuencias van en escala logarítmica.
  - Se puede desactivar o borrar la curva.
  - Un parámetro automatizado queda bloqueado en su deslizador ("Autom.").
- **Cambios en vivo**: mover deslizadores de efectos suena al instante. Agregar, quitar, omitir o reordenar efectos, o
  editar la automatización, rearma el grafo **sin detener** la reproducción.

### Corregido durante la revisión

- **Tono y tempo se colgaban.** Signalsmith arma su worklet con `toString()` de sus propias funciones, y Vite, al
  minificar la librería, rompía ese código: el worklet nunca respondía. Ahora se carga el archivo original de la
  librería como recurso aparte (`src/audio/signalsmith.ts`). Lo detectaron los e2e de tono y tempo.

### Verificación automática

| Chequeo | Resultado |
|---|---|
| `npm run lint`, `npm test`, `npm run build` | ✅ 89 tests unitarios |
| `npm run e2e` | ✅ 10 escenarios. Los de efectos **miden el sonido exportado**: el pasa bajos a 500 Hz apaga un tono de 5 kHz, omitirlo lo devuelve, la reverb deja cola, la puerta silencia −54 dB, +12 st dobla la frecuencia (440 → ~880 Hz), tempo 200 % dura la mitad y conserva 440 Hz, y la curva de volumen sube de silencio a pleno |
| Rendimiento, 10 min de audio | ✅ importar 142 ms · fade 136 ms · MP3 196 ms · zoom 0 ms |

### Pruebas manuales (Benja)

**iPhone (prioridad: tono, tempo y CPU)**
- [ ] Agregar **Tono (pitch)** a una voz y reproducir: ¿suena bien? ¿El iPhone se calienta o se corta el sonido?
- [ ] Exportar con tono: el audio exportado queda en sincronía con las otras pistas.
- [ ] **Tempo** de un clip a 80 % y a 125 %: tarda unos segundos y el tono no cambia.
- [ ] Reverb "Catedral" en una voz: al exportar se oye la cola al final.
- [ ] Automatización: 〽 en una pista, dibujar una subida de volumen con el dedo, mover un punto y borrar otro
      manteniendo presionado.
- [ ] Mover un deslizador de efecto mientras suena (cambia al instante) y agregar otro efecto mientras suena (no se corta).
- [ ] 3 pistas con 2–3 efectos cada una: ¿la reproducción va fluida?

### Limitaciones conocidas

- La automatización no se corre al cortar o pegar en la pista; queda en su lugar en el tiempo.
- En una pista con efecto de tono, la automatización de volumen y paneo (que va después del efecto) se adelanta ~120 ms
  respecto del audio. Los parámetros de efectos antes del tono sí van alineados.
- La curva de volumen interpola en ganancia lineal entre puntos, no en dB: se nota poco con puntos cercanos.
- La compensación de la ganancia automática del compresor es exacta con rodilla 0 y aproximada con rodilla > 0.

## Bloque A — Base multipista (2.1, 2.2, 2.3) ✅ publicado

Fecha: 30-11-2026.

### Qué incluye

- **Proyecto v2** (`src/project/model.ts`): pistas, clips (con ganancia, fades y curva), marcadores, maestro y video
  (este último se usa en el Bloque C).
- **Migración v1 → v2**: un proyecto de la fase 1 se abre como una pista con sus segmentos como clips seguidos, y se
  guarda ya migrado. Está probado con tests unitarios y en e2e.
- **Operaciones puras** (`src/project/ops.ts`): cortar, copiar, pegar, eliminar, recortar y duplicar sobre la pista
  elegida, con la misma lógica de la fase 1: eliminar junta lo que queda y pegar empuja lo que sigue. Además mover clips
  (también a otra pista), recortar sus bordes sin pasarse del audio disponible, dividir, duplicar e imán (se pegan a los
  bordes de otros clips, al cursor, a los marcadores y al 0).
- **Historial sobre el proyecto completo**: arrastrar un clip o mover un deslizador es UN solo paso de deshacer
  (`preview` → `commit`). Hay un **límite de memoria**: si el audio que retiene el historial pasa de 400 MB en iPhone
  (1,5 GB en PC), se descartan los pasos más antiguos. Esto resuelve el pendiente de la 1R.
- **Motor nuevo** (`src/audio/graph.ts`): la **misma función** arma el grafo para escuchar y para exportar, así que lo
  que suena es lo que se exporta. El recorrido es clip (ganancia y fades) → pista → volumen → paneo → maestro →
  limitador. La planificación de clips y fades es pura y tiene tests (`src/project/schedule.ts`).
- **Una sola copia del audio en memoria**: cada source usa directamente los datos de su `AudioBuffer`. Antes había dos
  copias; este era el otro pendiente de la 1R.
- **Interfaz multipista** (`src/components/Timeline.tsx`):
  - Tocar mueve el cursor y arrastrar selecciona un rango en una pista.
  - **Mantener presionado** un clip lo selecciona. Con el clip elegido, arrastrarlo lo mueve (también a otra pista) y
    arrastrar sus bordes lo recorta.
  - Arrastrar la regla de tiempo desplaza la vista y pellizcar hace zoom.
  - El panel del clip ofrece ganancia, fade in/out, curva, dividir, duplicar y eliminar.
- **Mezclador** (`src/components/Mixer.tsx`): por pista hay nombre, volumen, paneo, mute, solo, medidor y eliminar.
  El maestro tiene volumen, limitador y medidor. Todos los cambios suenan en vivo, sin detener la reproducción.

### Corregido durante la revisión

- **El limitador subía el volumen.** El `DynamicsCompressorNode` de Web Audio aplica una ganancia automática ("makeup")
  de +0,57 dB con la configuración del limitador. Ahora se compensa con una ganancia inversa (`limiterMakeup`, con test).
  La prueba e2e lo detectó al ver que un audio normalizado a −1 dBFS salía por encima de 0,95.
- **Bloqueos al importar y procesar audios largos** (eran ~220 ms y ahora 150–160 ms):
  - el render de una pista copia directo los clips sin fades;
  - mono → estéreo ya no copia el canal;
  - importar cede el hilo antes de dibujar.

### Verificación automática

| Chequeo | Resultado |
|---|---|
| `npm run lint`, `npm test`, `npm run build` | ✅ 74 tests unitarios |
| `npm run e2e` (Chromium, pantalla de 390 px) | ✅ 5 escenarios, sin errores en consola |
| Mezcla correcta | ✅ e2e: solo en la pista 2 a −6 dB → pico exportado ≈ 0,25 (tono de 0,5) |
| Rendimiento, 10 min de audio | ✅ tarea más larga: importar 153 ms · fade 158 ms · MP3 128 ms · zoom 0 ms |

Nota: los commits intermedios del bloque (historial, motor, persistencia) no compilan por sí solos, porque `App.tsx`
cambia recién en el último commit. El último commit del bloque sí deja todo en verde.

### Pruebas manuales (Benja) — antes del Bloque B

**iPhone (lo más importante: los gestos)**
- [ ] Abrir un proyecto de la fase 1: aparece "Proyecto actualizado a multipista" y suena igual que antes.
- [ ] **+ Pista** con un segundo audio: aparece una pista nueva en el cursor.
- [ ] Mantener presionado un clip (≈0,4 s): vibra y aparece su panel; sin soltar, arrastrarlo lo mueve.
- [ ] Con el clip elegido: arrastrarlo a la otra pista; arrastrar sus bordes amarillos para recortarlo.
- [ ] Con el imán activado 🧲, el clip se pega al final de otro clip y al cursor.
- [ ] Arrastrar la regla de tiempo (arriba) desplaza; pellizcar con dos dedos hace zoom.
- [ ] Al mantener presionado NO aparece la lupa ni el menú de copiar de iOS.
- [ ] Mezclador: mover volumen y paneo mientras suena (se oye el cambio al instante), mute y solo.
- [ ] Exportar la mezcla de unos **5 minutos con 3 pistas** en MP3: ¿cuánto tarda? ¿La app sigue viva?
- [ ] Deshacer y rehacer después de mover clips y mover deslizadores (un paso por gesto).
- [ ] Cerrar y reabrir: pistas, clips, fades y mezcla siguen ahí.

**PC**
- [ ] Arrastrar varios archivos a la ventana con un proyecto abierto: cada uno queda en su propia pista.
- [ ] Ctrl + rueda (zoom), Shift + rueda (desplazar), Supr con un clip elegido (lo elimina).

### Pendiente para los bloques siguientes

- Efectos y automatización (Bloque B). En el grafo ya está marcado dónde van los efectos de cada pista.
- Marcadores (crear, nombrar y saltar), SFX, video y `.onda.zip` (Bloque C). Los marcadores ya se dibujan y el imán ya
  los usa.
- Mover varios clips a la vez y deslizar el contenido dentro de un clip (*slip*): no están en el plan; si los quieres,
  dímelo.
