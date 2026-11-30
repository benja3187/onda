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

- **Tocar** la onda: mueve el cursor. **Arrastrar**: selecciona.
- Sin selección, los procesos (fade, normalizar…) se aplican a todo.
- **Pegar** inserta en el cursor, o reemplaza la selección si hay una.
- **+ Unir** agrega otros audios al final.
- **Exportar**: muestra el progreso y se puede cancelar. En iPhone, al terminar toca **Guardar / Compartir** →
  "Guardar en Archivos".

### Atajos en PC
| Tecla | Acción |
|---|---|
| Espacio | Reproducir / pausa |
| Ctrl+X / C / V | Cortar / copiar / pegar |
| Supr | Eliminar selección |
| Ctrl+D | Duplicar selección |
| S | Dividir en el cursor |
| Ctrl+Z / Ctrl+Y | Deshacer / rehacer |
| Ctrl+A | Seleccionar todo |
| Ctrl + rueda | Zoom |
