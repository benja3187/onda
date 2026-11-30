# 〰 Onda

Editor de audio personal que funciona en el navegador, se instala como app en el iPhone y en el PC,
guarda todo en el dispositivo y no cuesta nada.

## 1. Abrirlo en tu PC (Windows)

1. Instala **Node.js LTS** desde nodejs.org y **Git** desde git-scm.com.
2. Descomprime esta carpeta, por ejemplo en `C:\Users\<tú>\Proyectos\onda`.
3. Abre una terminal en esa carpeta y ejecuta:
   ```
   npm install
   npm run dev
   ```
4. Abre la URL que aparece (`http://localhost:5173/onda/`).
5. Para seguir desarrollando con Claude Code, ejecuta `claude` en esa misma carpeta.
   El archivo `CLAUDE.md` le da todo el contexto del proyecto y las fases siguientes.

> Antes del primer commit propio, configura tu nombre y correo de GitHub en el proyecto:
> `git config user.name "Tu nombre"` y `git config user.email "tu-correo-de-github"`.

## 2. Publicarlo gratis (para usarlo en el iPhone)

1. Crea un repositorio en GitHub llamado **onda**. Con cuenta gratis, Pages exige que sea **público**
   (tus audios no se suben: quedan solo en tu dispositivo). Para usar un repositorio privado necesitas GitHub Pro,
   que como estudiante obtienes gratis con el GitHub Student Developer Pack.
2. En la carpeta del proyecto:
   ```
   git remote add origin https://github.com/<tu-usuario>/onda.git
   git push -u origin main
   ```
3. En GitHub: **Settings → Pages → Source: GitHub Actions**.
4. Espera 1–2 minutos (pestaña **Actions**). Tu app queda en `https://<tu-usuario>.github.io/onda/`.

Cada vez que hagas `git push`, se publica sola la nueva versión.

## 3. Instalarlo en el iPhone

1. Abre `https://<tu-usuario>.github.io/onda/` en **Safari**.
2. Botón **Compartir → Agregar a pantalla de inicio**.
3. Ábrela desde el ícono. Funciona sin internet después de la primera vez.

Si no suena, revisa el interruptor de silencio del iPhone.

## Manual de uso

### Empezar
- **Abrir**: importa audio o video (MP3, WAV, M4A, AAC, MP4, MOV) como un proyecto nuevo. En el PC también puedes
  arrastrar archivos a la ventana.
- **Nuevo** → **Vacío** o una **plantilla**: *Reel 30 s*, *TikTok 60 s* o *Short 45 s*. Cada plantilla trae pistas
  de música, voz y SFX, marcadores de gancho y cierre, la duración justa y el destino de exportación.
  En una plantilla, elige la pista (por ejemplo "Música") y toca **+ Pista**: el audio entra en esa pista.
- **?** abre la **guía**: funciones, modos de separación, estilos de automix, efectos, atajos y problemas comunes.
- Todo se guarda solo en este dispositivo. Para pasarlo a otro, usa **📦 Guardar respaldo .onda.zip**.

### Editar con el dedo (o el mouse)
- **Tocar** una pista mueve el cursor. **Arrastrar** en una pista selecciona un rango de esa pista.
- **Mantener presionado un clip** lo selecciona y abre su panel: ganancia, fades, tempo, dividir, duplicar y
  eliminar. Con el clip elegido:
  - **arrastrarlo** lo mueve, también a otra pista;
  - **arrastrar sus bordes amarillos** lo recorta.
- **Arrastrar la regla de tiempo** (arriba) desplaza la vista. **Pellizcar** hace zoom.
- **↕ Altura** (Normal, Grande, Enorme) agranda las pistas y **≋ ×1/×2/×4** amplía la onda (solo la vista). Se
  recuerdan en cada dispositivo.
- Después de separar en stems aparecen **pestañas** (Todas · Voz · Batería · Bajo · Otros): cada stem se ve solo y a
  pantalla completa.
- **🧲 Imán**: pega los clips a otros clips, al cursor, a los marcadores y a la grilla de beats.
- **Editar** y **Procesar** actúan sobre la pista elegida (sin selección, sobre toda la pista):
  - Editar: cortar, copiar, pegar, eliminar, recortar, dividir, duplicar y **quitar silencios** largos.
  - Procesar: fades, normalizar, ±3 dB, silenciar, invertir y **quitar ruido**.
- **Deshacer y rehacer** funcionan para todo. Mover un clip o un deslizador es un solo paso.

### Mezclar
- **Mezclador**: volumen, paneo, mute, solo y medidor por pista; maestro con limitador.
- **Efectos** de la pista elegida: EQ, compresor, reverb, delay, filtros, distorsión, puerta de ruido y tono, con
  presets. ⏻ omite un efecto y ↑ ↓ cambian el orden.
- **Automatización**: toca 〽 en una pista, o junto a un parámetro de efecto.
  - Tocar la pista agrega un punto, arrastrarlo lo mueve y mantenerlo presionado lo borra.
- **Tempo** (panel del clip): cambia la velocidad sin cambiar el tono.

### Sonidos, video y marcadores
- **SFX**: genera whoosh, riser, impacto, glitch, pop, swoosh o beep y agrégalo en el cursor (pista SFX). También
  puedes usar tu **biblioteca**: importa sonidos, etiquétalos y búscalos; se conserva entre proyectos.
- **🎬 Video de referencia**: su audio va a una pista y el video se ve arriba, sincronizado con el audio.
- **Marcadores**: ◆ o la tecla M agregan uno en el cursor; ◀◆ ◆▶ (o `[` `]`) saltan entre ellos.

### Para redes
- **Para redes → Medir la mezcla**: sonoridad integrada (LUFS), de corto plazo y pico real (dBTP).
- **Ducking**: elige la pista de voz y la intensidad, y toca **Aplicar ducking**. La música baja sola cuando hay voz,
  y queda como automatización editable.
- **Grilla de beats**: "Detectar tempo" en la pista de música, y el imán pegará clips y SFX a los beats. El automix
  la deja puesta sola.
- **Exportar → Destino** (TikTok, Reels, Shorts o YouTube):
  - deja el audio en **−14 LUFS** con **pico real ≤ −1 dBTP**;
  - lo recorta a la duración del video, o a la de la plantilla;
  - nombra el archivo según el destino.
  En el iPhone, al terminar toca **Guardar / Compartir** → "Guardar en Archivos".

### Estación PC y Automix
- **Estación PC** (en el PC, con `estacion\iniciar_estacion.bat` abierto):
  - pega un link para descargar el audio;
  - o elige un clip y sepáralo en stems (voz, batería, bajo…);
  - en el iPhone, usa "+ Stems desde Archivos" con la carpeta de OneDrive.
  Ver `estacion/README.md`.
- **Automix**: agrega canciones (o usa las del proyecto), ordénalas y toca **Crear mix**. Las transiciones caen en el
  beat y el tempo se ajusta. Cada transición se puede escuchar, cambiar de estilo y retocar a mano.
  Con el estilo **Sin voz (stems)**, la Estación quita la voz de la canción que sale para que no se pisen dos voces
  (sin la Estación, la voz se atenúa con EQ).

### ✨ Asistente de IA (PC)
- Abre el panel **Asistente de IA**, escribe o toca 🎤 y di lo que quieres: *"haz que la voz suene clara"*, *"baja la
  música 6 dB"*, *"fade de salida de 3 segundos"*, *"déjalo listo para TikTok"*.
- Puede ajustar volumen, paneo, mute/solo, efectos con presets, fades, ducking, destino de exportación, normalizar,
  quitar ruido o silencios, marcadores y el maestro. Todo queda como **un solo paso**: Deshacer lo revierte.
- Necesita la Estación y Ollama en el PC (ver `estacion/README.md`). El modelo corre en tu PC; el proyecto no sale de
  él.

### Atajos en PC
| Tecla | Acción |
|---|---|
| Espacio | Reproducir / pausa |
| Ctrl+X / C / V | Cortar / copiar / pegar |
| Supr | Eliminar selección (o el clip elegido) |
| Ctrl+D | Duplicar |
| S | Dividir en el cursor (o el clip elegido) |
| M | Marcador en el cursor |
| [ / ] | Marcador anterior / siguiente |
| Ctrl+Z / Ctrl+Y | Deshacer / rehacer |
| Ctrl+A | Seleccionar toda la pista |
| Ctrl + rueda | Zoom |
| Shift + rueda | Desplazar |
| Esc | Quitar selección |

### Si algo no funciona
- **No suena en el iPhone**: revisa el interruptor de silencio (al costado) y el volumen.
- **No aparece la versión nueva**: cierra y abre la app dos veces.
- **"Sin espacio"**: exporta y guarda un respaldo, y empieza un proyecto nuevo.
- **La Estación no conecta**: abre `iniciar_estacion.bat` y acepta el permiso de "red local" de Chrome.
