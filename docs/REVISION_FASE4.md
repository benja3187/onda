# Revisión de la Fase 4 — Automix

**Estado: completa en el PC. Falta probarla con canciones reales (las pruebas automáticas usan pistas sintéticas).**

Fecha: 30-11-2026.

## Qué incluye

- **Análisis** (`src/automix/analysis.ts`, TypeScript puro en un Web Worker, con caché por audio en IndexedDB):
  - **BPM**: autocorrelación de los ataques y afinado con un "peine" sobre toda la canción; precisión ~0,02 BPM.
  - **Beats y downbeats**: la grilla se ajusta a la muestra, y el downbeat se elige como la fase con más graves.
  - **Tonalidad**: cromagrama con perfiles de Krumhansl, expresada en la **rueda Camelot**.
  - **Sonoridad integrada (LUFS)** según ITU-R BS.1770-4, con filtro K y compuertas.
  - **Energía por compás**, con intro y outro.
- **Automix** (`src/automix/mix.ts`, puro):
  - **Orden automático** (editable): tonalidad compatible, tempo cercano y energía que no cae.
  - **Plan**: tempo común (el de la primera canción) y transiciones que empiezan en un **inicio de frase de 8
    compases** de A, con el primer downbeat de B justo ahí.
  - **Ajuste de tempo** con Signalsmith (no cambia el tono), contemplando doble y mitad de tempo.
  - Si el tempo es muy distinto (más que el máximo configurado), la transición pasa a **corte en el beat**.
  - Si las tonalidades no son compatibles (Camelot ±1 o relativa), la transición se acorta a 4 compases.
  - **Volumen igualado** a −14 LUFS, opcional, con la ganancia de cada clip.
  - **Estilos**: crossfade, intercambio de graves (EQ swap), corte en el beat y salida con eco (delay a tempo).
- **Resultado editable**: dos pistas ("Automix A/B"), clips normales, EQ y delay con **automatización**, y un
  **marcador** en cada transición. Todo se retoca a mano.
- **Panel "Automix"**:
  - Agregar canciones, o usar las pistas del proyecto (por ejemplo, las descargadas con la Estación).
  - Ver BPM, tonalidad, LUFS y duración de cada una, y reordenar o pedir orden automático.
  - Opciones: estilo, compases, tempo máximo e igualar volumen.
  - "Crear mix", y luego por transición: **cambiar el estilo y regenerarla** o **▶ Escucharla** (4 compases antes y
    después).

## Cambios respecto del plan (regla 10)

- **Sin Essentia.js.** Tiene licencia AGPL y varios MB de WASM. El análisis propio cubre lo que el automix necesita y
  está probado con pistas sintéticas. La Estación (librosa ya instalado) podría dar un análisis más preciso más
  adelante.
- **Ajuste de tempo con Signalsmith**, que ya está en la app, en vez de Rubber Band o SoundTouch. Se midió su
  precisión: los beats quedan a 3 ms o menos de donde deben, con factores de 0,975 a 1,025.
- **"Transición sin voz" con stems queda pendiente.** Requiere separar cada canción en la Estación; por ahora el
  intercambio de graves cubre ese caso.
- **No se evita pisar voces.** Sin stems no hay una forma confiable de detectarlas; se mitiga transicionando en las
  frases finales (outro).

## Verificación

| Chequeo | Resultado |
|---|---|
| Tests unitarios | ✅ 129 en total (23 nuevos): BPM de 96 a 174, downbeat a ±15 ms incluso empezando a mitad de compás, grilla estable en 3 min, tonalidades y rueda Camelot, LUFS (−20 dBFS → −20 LUFS; +6 dB → +6 LU), plan alineado a frases, tempo doble/mitad, corte por tempo, transición corta por tonalidad, orden automático y curvas de cada estilo |
| e2e automix | ✅ 5 canciones (117–123 BPM, tonalidades distintas): BPM detectado con error menor a 0,3; **mix en 4,8 s** (criterio < 30 s); en el WAV exportado, **todos los golpes de las 4 transiciones caen en la grilla de 0,5 s (±8 ms)** durante los 16 s de cada transición; regenerar una transición con otro estilo |
| Suite completa | ✅ lint, build y 18 e2e |

## Corregido durante la revisión

- Al llevar el primer beat al inicio de la canción se perdía la fase del compás. Ahora se calcula aparte y tiene un
  test, con una canción que empieza a mitad de compás.
- La grilla gruesa (cuadros de 512 muestras) dejaba un error de hasta 1 BPM y 40 ms. Ahora hay afinado de tempo sobre
  toda la canción y ajuste a la muestra.

## Pruebas manuales (Benja)

- [ ] Automix con 5 canciones reales (por ejemplo, descargadas con la Estación) del mismo estilo.
- [ ] Escuchar cada transición (▶) y cambiar el estilo de la que no guste.
- [ ] Retocar a mano la automatización de una transición y exportar.
- [ ] Probar una canción de tempo libre o con cambios de tempo (el análisis supone tempo constante).

## Limitaciones

- Tempo constante: canciones en vivo o con cambios de tempo quedan aproximadas.
- El ajuste de tempo crea audios nuevos (unos 85 MB en memoria por canción de 4 min).
