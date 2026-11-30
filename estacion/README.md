# Estación PC de Onda

Programa en Python que corre en tu PC (Windows + NVIDIA) y hace lo que el navegador no puede:

- **Descargar** audio desde YouTube, TikTok, Instagram y todo lo que soporte [yt-dlp](https://github.com/yt-dlp/yt-dlp).
- **Separar stems con la GPU** con [audio-separator](https://github.com/nomadkaraoke/python-audio-separator):
  4 stems (~20 s por canción en una RTX 2050), 6 stems, batería por piezas, voz principal frente a coros y 6 stems de
  máxima calidad.

## Instalar (una vez)

1. Necesitas **Python 3.12** (python.org) y **FFmpeg** (`winget install Gyan.FFmpeg`).
2. Doble clic en **`instalar.bat`**. Instala todo en `C:\OndaEstacion`, **fuera de OneDrive**, y ocupa unos 6 GB con
   los modelos.
   Para usar otra carpeta, define la variable de entorno `ONDA_ESTACION_DIR`.

## Usar

1. Doble clic en **`iniciar_estacion.bat`** y deja la ventana abierta.
2. En Chrome, abre Onda → sección **"Estación PC"**. La primera vez Chrome pide permiso para acceder a la **red
   local**: acéptalo.
3. Pega un link para descargar, o elige un clip y toca **Separar clip**.

Cada resultado también se copia a **`OneDrive\Onda Estación`**. En el iPhone: Onda → "Estación PC" →
**"+ Stems desde Archivos"** → elige los archivos de la canción.

## Asistente de IA (opcional)

El panel "✨ Asistente de IA" de Onda entiende órdenes en español ("baja la música cuando hablo y déjalo para
TikTok") y las aplica al proyecto. El modelo corre en este PC con [Ollama](https://ollama.com):

1. Instala Ollama (queda abierto en la bandeja del sistema al iniciar Windows).
2. Una vez: `ollama pull qwen2.5:3b` (~1,9 GB).
3. Abre la Estación como siempre. `/salud` indica si el asistente está listo.

Otro modelo: variable de entorno `ONDA_MODELO_IA` (por ejemplo `qwen2.5:7b`, más lento en 4 GB de VRAM).

## Detalles

- API en `http://127.0.0.1:8765`, que solo se puede usar desde este PC. Los endpoints están en `onda_estacion/app.py`.
- Prueba de velocidad: `C:\OndaEstacion\.venv\Scripts\python.exe -m onda_estacion.medir [archivo.wav] [modos…]`.
- La caché de separaciones se limita sola a 3 GB y se puede vaciar desde la app.
- Tests: `pip install -r requirements-dev.txt numpy soundfile && pip install --no-deps -e . && pytest`.
