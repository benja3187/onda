# Revisión de la Fase 2 — Edición pro

La fase se entrega en 3 bloques. Cada bloque se publica y se prueba en el iPhone antes de seguir.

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
