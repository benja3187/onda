# Revisión de la Fase 3 — Estación PC

**Estado: completa y probada en el PC de Benja (RTX 2050, 4 GB). Falta probar la conexión desde la app publicada en
Chrome (permiso de red local) y el flujo con el iPhone por OneDrive.**

Fecha: 30-11-2026.

## Qué incluye

- **`estacion/`**: servidor FastAPI en `127.0.0.1:8765`, que solo se puede usar desde este PC.
  - Cola de trabajos que procesa uno a la vez, porque la GPU es una sola, con progreso, cancelar y resultados por id.
  - `GET /salud` informa la GPU, los modelos instalados, los modos, la versión de yt-dlp y la carpeta de salida.
  - Rutas: `POST /trabajos/descargar`, `POST /trabajos/separar`, `POST /trabajos/actualizar`, `GET /trabajos/{id}`,
    `DELETE /trabajos/{id}`, `GET /archivos/{id}`, `GET`/`PUT /config` y `DELETE /cache`.
  - CORS solo para `localhost:5173/4173` y `benja3187.github.io`. Además responde la cabecera
    `Access-Control-Allow-Private-Network`, que pedía Chrome antiguo.
- **Instalación fuera de OneDrive**: `instalar.bat` deja todo en `C:\OndaEstacion`, unos 4 GB de entorno más 2,1 GB de
  modelos. Comprueba FFmpeg; Deno, que yt-dlp necesita para YouTube, se instala desde PyPI sin winget.
- **Descargas**: yt-dlp corre como proceso aparte, así que el botón "Actualizar descargador" funciona sin reiniciar. Los
  errores llegan a la app en palabras claras (privado, sitio no compatible).
- **Separación**: audio-separator 0.48.0 con 5 modos. Los modos de batería y coros trabajan en dos pasos: primero se
  separa la batería o la voz, y después esa parte se divide.
- **Caché** por huella del audio y modo, con un límite automático de 3 GB porque el disco C: está casi lleno.
- **Copia para el iPhone** en `OneDrive\Onda Estación\<canción>\`, con archivos llamados "Canción - Voz.wav". Es
  configurable con `PUT /config`.
- **App** (sección "Estación PC"):
  - Indicador de conexión, descargar desde un link a una pista nueva en el cursor, y separar el clip elegido.
  - Los stems entran como pistas `stem` **agrupadas** (nombre y color de la canción) debajo de la original, y la
    original queda silenciada. Deshacer lo revierte.
  - El audio se envía a la Estación como WAV de 32 bits flotante, sin pérdida.
  - "+ Stems desde Archivos" agrupa por nombre los archivos de la carpeta de OneDrive (para el iPhone).
  - La app pide el permiso de "red local" de Chrome con `targetAddressSpace: 'loopback'`.

## Cambios respecto del plan (avisados y aprobados)

- Python 3.12, porque ya estaba instalado, en vez de 3.11.
- Carpeta de OneDrive en vez de iCloud, porque iCloud para Windows no está instalado. Se puede cambiar.
- Modo por defecto `htdemucs` (rápido); `htdemucs_ft` no se incluyó. La calidad máxima es BS-Roformer-SW.

## Medición en la RTX 2050 (canción de 4 min)

| Modo | Tiempo | Criterio |
|---|---|---|
| 4 stems (htdemucs) | **17,8 s** | ✅ < 1 min |
| 6 stems (htdemucs_6s) | 21,4 s | |
| Batería por piezas (htdemucs + MDX23C DrumSep) | 2,4 min | |
| Voz principal y coros (htdemucs + Mel-Roformer Karaoke) | 6,9 min | lento en 4 GB |
| 6 stems máxima calidad (BS-Roformer-SW) | 8,4 min | lento en 4 GB |
| Descargar un video de YouTube (19 s) | **12 s** | ✅ < 1 min |

La primera vez que se usa cada modo se descarga su modelo, de 50 a 900 MB.

## Corregido durante la revisión

- **Faltaba `audioread`**: librosa 1.0 ya no lo instala, pero audio-separator lo usa, así que la primera prueba falló
  en todos los modos. Ahora está en `requirements.txt`.
- **Rutas demasiado largas**: los nombres que encadena audio-separator en los modos de dos pasos superaban el límite de
  260 caracteres de Windows. Ahora cada stem se renombra corto en cada paso.
- **Progreso mal estimado**: la estimación leía la duración con `wave`, que no sabe leer WAV flotantes. Ahora usa
  soundfile, las velocidades medidas son las de partida, y solo se recalibra con audios de 30 s o más.
- **Caché sin límite**: una sola canción probada en los 5 modos ocupó 2,8 GB. Ahora hay un límite de 3 GB.

## Verificación

| Chequeo | Resultado |
|---|---|
| `pytest` (estacion) | ✅ 18 tests sin GPU (separador y descargador simulados): modos, dos pasos, caché y su límite, cola y cancelar, CORS, errores, nombres seguros. En GitHub Actions: `.github/workflows/estacion.yml` |
| App: lint, 106 tests unitarios, build | ✅ |
| e2e contra una Estación simulada | ✅ descargar → pista nueva; separar → 4 stems agrupados debajo de la original, en mute, que se revierten con deshacer; se envía WAV flotante; sin conexión explica cómo iniciarla; importar stems agrupa por nombre |
| Servidor real con la GPU, por HTTP | ✅ separar 30 s en 9 s; descarga real de YouTube; CORS para `benja3187.github.io` |

## Pruebas manuales (Benja)

**PC**
- [ ] Doble clic en `estacion\iniciar_estacion.bat` y deja la ventana abierta.
- [ ] Abrir https://benja3187.github.io/onda/ en Chrome → sección "Estación PC" → **aceptar el permiso de red local**
      → debe decir "● Conectada · NVIDIA GeForce RTX 2050 (4 GB)".
- [ ] Pegar un link de YouTube o TikTok → la pista aparece en menos de 1 minuto.
- [ ] Elegir el clip (mantener presionado) → "4 stems (rápido)" → Separar → 4 pistas en unos 20 s.
- [ ] Probar "Batería por piezas" con una canción con batería clara.

**iPhone**
- [ ] Separar en el PC → en el iPhone, sección "Estación PC" → "+ Stems desde Archivos" → OneDrive → Onda Estación →
      elegir todos los archivos de la canción → quedan como pistas agrupadas.

## Limitaciones

- En una GPU de 4 GB, los modos Roformer (coros, máxima calidad) tardan varios minutos.
- La Estación solo funciona en este PC (`127.0.0.1`), por diseño. Desde el iPhone se usa la carpeta de OneDrive.
- Úsala solo con contenido que tengas derecho a usar.
