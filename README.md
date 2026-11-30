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

## Cómo se usa

- **Tocar** una pista: mueve el cursor. **Arrastrar** en una pista: selecciona un rango de esa pista.
- **Mantener presionado un clip**: lo selecciona (abre su panel: ganancia, fades, dividir, duplicar, eliminar).
  Con el clip elegido: **arrastrarlo** lo mueve (también a otra pista) y **arrastrar sus bordes** lo recorta.
- **Arrastrar la regla de tiempo** (arriba): desplaza. **Pellizcar**: zoom. 🧲 activa el imán.
- Editar y Procesar actúan sobre la pista elegida; sin selección, los procesos se aplican a toda la pista.
- **Pegar** inserta en el cursor de la pista elegida, o reemplaza la selección si hay una.
- **+ Pista** agrega audios como pistas nuevas en el cursor. **Mezclador**: volumen, paneo, mute, solo y limitador.
- **Efectos** (pista elegida): EQ, compresor, reverb, delay, filtros, distorsión, puerta de ruido y tono, con presets.
  ⏻ omite un efecto; ↑ ↓ cambian el orden.
- **Automatización**: 〽 en una pista (o junto a un parámetro de efecto). Toca para agregar puntos, arrástralos para
  moverlos y mantén presionado uno para borrarlo.
- **Tempo** (panel del clip): cambia la velocidad sin cambiar el tono.
- **SFX**: genera whoosh, riser, impacto, glitch, pop, swoosh o beep y agrégalo al cursor (pista SFX), o usa tu
  **biblioteca** (importa sonidos, etiquétalos y búscalos; se conserva entre proyectos).
- **Marcadores**: ◆ o la tecla M agregan uno en el cursor; ◀◆ ◆▶ (o `[` `]`) saltan entre ellos.
- **🎬 Video de referencia**: su audio va a una pista y el video se ve arriba, sincronizado.
- **📦 Respaldo .onda.zip**: guarda TODO el proyecto (sin pérdida) para pasarlo entre el iPhone y el PC; 📂 lo abre.
- **Estación PC** (en el PC, con `estacion\iniciar_estacion.bat` abierto): pega un link para descargar el audio, o
  elige un clip y sepáralo en stems (voz, batería, bajo…). Ver `estacion/README.md`.
- **Automix**: agrega canciones (o usa las del proyecto), ordénalas y toca "Crear mix": transiciones en el beat,
  con el tempo ajustado. Cada transición se puede escuchar, cambiar de estilo y editar a mano.
- **Exportar** guarda la mezcla de todas las pistas (con la cola de reverb/delay al final).
- **Exportar**: muestra el progreso y se puede cancelar. En iPhone, al terminar toca **Guardar / Compartir** →
  "Guardar en Archivos".

### Atajos en PC
| Tecla | Acción |
|---|---|
| Espacio | Reproducir / pausa |
| Ctrl+X / C / V | Cortar / copiar / pegar |
| Supr | Eliminar selección |
| Ctrl+D | Duplicar selección |
| S | Dividir en el cursor (o el clip elegido) |
| Ctrl+Z / Ctrl+Y | Deshacer / rehacer |
| Ctrl+A | Seleccionar todo |
| Ctrl + rueda | Zoom |
| Shift + rueda | Desplazar |
| Esc | Quitar selección |
| M | Marcador en el cursor |
| [ / ] | Marcador anterior / siguiente |
