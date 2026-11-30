import { ReactNode, useState } from 'react';

/**
 * Guía de funciones y modos (botón "?"). Un tema a la vez, con chips grandes
 * para el dedo. El contenido es estático: no depende del proyecto.
 */
interface Tema {
  id: string;
  titulo: string;
  cuerpo: ReactNode;
}

const ATAJOS: [string, string][] = [
  ['Espacio', 'Reproducir / pausa'],
  ['Ctrl+X / C / V', 'Cortar / copiar / pegar'],
  ['Supr', 'Eliminar selección o clip'],
  ['Ctrl+D', 'Duplicar'],
  ['S', 'Dividir en el cursor'],
  ['M', 'Marcador'],
  ['[ / ]', 'Marcador anterior / siguiente'],
  ['Ctrl+Z / Ctrl+Y', 'Deshacer / rehacer'],
  ['Ctrl+A', 'Seleccionar toda la pista'],
  ['Ctrl + rueda', 'Zoom'],
  ['Shift + rueda', 'Desplazar'],
  ['Esc', 'Quitar selección'],
];

/** Tabla "nombre → para qué sirve" (modos, estilos, efectos). */
const Modos = ({ filas }: { filas: [string, string][] }) => (
  <table className="keys guide-modes">
    <tbody>
      {filas.map(([k, v]) => (
        <tr key={k}>
          <td>
            <b>{k}</b>
          </td>
          <td>{v}</td>
        </tr>
      ))}
    </tbody>
  </table>
);

export const TEMAS: Tema[] = [
  {
    id: 'empezar',
    titulo: 'Empezar',
    cuerpo: (
      <ol className="tips">
        <li>
          <b>Abrir</b>: importa audio o video (MP3, WAV, M4A, MP4, MOV) como proyecto nuevo. En el PC también puedes
          arrastrar archivos a la ventana.
        </li>
        <li>
          <b>Nuevo</b> → <b>Vacío</b> o una plantilla (<i>Reel 30 s</i>, <i>TikTok 60 s</i>, <i>Short 45 s</i>): trae pistas
          de música, voz y SFX, la duración y el destino de exportación.
        </li>
        <li>
          <b>+ Pista</b> agrega otro audio. En una plantilla, elige antes la pista (por ejemplo "Música").
        </li>
        <li>Todo se guarda solo en este dispositivo. Para pasarlo a otro: 📦 Guardar respaldo .onda.zip.</li>
      </ol>
    ),
  },
  {
    id: 'ver',
    titulo: 'Ver la onda',
    cuerpo: (
      <ul className="tips">
        <li>
          <b>↕ Altura</b>: Normal, Grande o Enorme. Pistas más altas = onda más grande (se recuerda en este dispositivo).
        </li>
        <li>
          <b>≋ ×1 / ×2 / ×4</b>: amplía la onda hacia arriba y abajo para ver partes suaves. Es solo la vista: no cambia el
          volumen.
        </li>
        <li>
          <b>＋ / －</b> o <b>pellizcar</b>: zoom en el tiempo. <b>Ver todo</b>: el proyecto completo.
        </li>
        <li>
          <b>Arrastrar la regla</b> (la franja de tiempo de arriba) desplaza la vista.
        </li>
        <li>
          <b>Pestañas de stems</b>: después de separar, cada stem tiene su pestaña y se ve solo, a pantalla completa.
          "Todas" vuelve a la vista normal.
        </li>
      </ul>
    ),
  },
  {
    id: 'editar',
    titulo: 'Editar',
    cuerpo: (
      <ul className="tips">
        <li>
          <b>Tocar</b> una pista mueve el cursor. <b>Arrastrar</b> selecciona un rango de esa pista.
        </li>
        <li>
          <b>Mantener presionado un clip</b> lo elige y abre su panel (ganancia, fades, tempo, dividir, duplicar, eliminar).
          Luego arrástralo para moverlo (también a otra pista) o arrastra sus bordes amarillos para recortarlo.
        </li>
        <li>
          <b>🧲 Imán</b>: pega los clips a otros clips, al cursor, a los marcadores y a la grilla de beats.
        </li>
        <li>
          <b>Editar</b>: cortar, copiar, pegar, eliminar, recortar, dividir, duplicar y quitar silencios largos.
        </li>
        <li>
          <b>Procesar</b>: fades, normalizar, ±3 dB, silenciar, invertir y quitar ruido. Nunca destruye el original:
          deshacer siempre funciona.
        </li>
        <li>
          <b>Marcadores</b>: ◆ (o M) agrega uno en el cursor; ◀◆ ◆▶ saltan entre ellos.
        </li>
      </ul>
    ),
  },
  {
    id: 'mezclar',
    titulo: 'Mezclar y efectos',
    cuerpo: (
      <>
        <ul className="tips">
          <li>
            <b>Mezclador</b>: volumen, paneo, <b>M</b> (silenciar), <b>S</b> (solo) y medidor por pista; maestro con
            limitador.
          </li>
          <li>
            <b>Efectos</b> de la pista elegida, con presets. ⏻ omite un efecto y ↑ ↓ cambian el orden.
          </li>
          <li>
            <b>〽 Automatización</b>: toca la pista para agregar puntos, arrástralos para moverlos y mantén presionado uno
            para borrarlo.
          </li>
        </ul>
        <Modos
          filas={[
            ['EQ 3 / 5 bandas', 'Graves, medios y agudos. "Voz clara" para voces.'],
            ['Compresor', 'Empareja el volumen de la voz (fuerte y suave más parecidos).'],
            ['Reverb', 'Espacio: sala, salón o catedral.'],
            ['Delay', 'Eco repetido; se puede ajustar al tempo.'],
            ['Pasa bajos / altos', 'Quita agudos (efecto "detrás de la pared") o graves (efecto teléfono).'],
            ['Distorsión', 'Saturación y suciedad.'],
            ['Puerta de ruido', 'Silencia lo que está por debajo de un umbral (ruido entre frases).'],
            ['Tono', 'Sube o baja el tono sin cambiar la velocidad.'],
          ]}
        />
      </>
    ),
  },
  {
    id: 'stems',
    titulo: 'Estación y stems',
    cuerpo: (
      <>
        <ul className="tips">
          <li>
            En el PC, abre <b>estacion\iniciar_estacion.bat</b> y deja la ventana abierta. En "Estación PC", acepta el
            permiso de <b>red local</b> de Chrome.
          </li>
          <li>
            <b>Descargar</b>: pega un link (YouTube, TikTok…) y toca Descargar. El audio llega a una pista nueva.
          </li>
          <li>
            <b>Separar</b>: mantén presionado un clip, elige el modo y toca "Separar clip". Cada stem queda en su pista y
            en su <b>pestaña</b>; la pista original queda silenciada.
          </li>
          <li>
            En el iPhone: "+ Stems desde Archivos" → OneDrive → Onda Estación.
          </li>
        </ul>
        <Modos
          filas={[
            ['4 stems (rápido)', 'Voz, batería, bajo y otros. ~20 s por canción. El más usado.'],
            ['6 stems', 'Suma guitarra y piano. ~25 s.'],
            ['6 stems (máxima calidad)', 'Mejor separación, pero ~8 min por canción.'],
            ['Batería por piezas', 'Bombo, caja, hi-hat, toms y platillos. ~2,5 min.'],
            ['Voz principal y coros', 'Separa la voz principal de los coros. ~7 min.'],
          ]}
        />
      </>
    ),
  },
  {
    id: 'automix',
    titulo: 'Automix',
    cuerpo: (
      <>
        <ul className="tips">
          <li>
            Agrega canciones (o "Usar las pistas del proyecto"). Onda detecta BPM, tonalidad y volumen de cada una.
          </li>
          <li>
            "Ordenar automático" elige el orden que mejor encadena tonalidad y tempo. Luego toca <b>Crear mix</b>.
          </li>
          <li>Cada transición se puede escuchar (▶), cambiar de estilo y retocar a mano.</li>
        </ul>
        <Modos
          filas={[
            ['Crossfade', 'Una baja mientras la otra sube. Suave, sirve para todo.'],
            ['Intercambio de graves (EQ)', 'La nueva entra sin graves y se intercambian a la mitad. Estilo DJ.'],
            ['Corte en el beat', 'Cambio seco justo en un compás. Para canciones muy distintas.'],
            ['Salida con eco', 'La canción que sale se va en eco a tempo.'],
            ['Sin voz (stems)', 'La que sale pierde su voz antes de la transición (necesita la Estación): no se pisan dos voces.'],
          ]}
        />
      </>
    ),
  },
  {
    id: 'redes',
    titulo: 'Para redes',
    cuerpo: (
      <ul className="tips">
        <li>
          <b>Medir la mezcla</b>: sonoridad (LUFS) y pico real (dBTP).
        </li>
        <li>
          <b>Ducking</b>: elige la pista de voz y la intensidad; la música baja sola cuando hay voz.
        </li>
        <li>
          <b>Detectar tempo</b>: grilla de beats para que el imán pegue clips y SFX a los beats.
        </li>
        <li>
          <b>Exportar → Destino</b> (TikTok, Reels, Shorts, YouTube): deja el audio a −14 LUFS y pico ≤ −1 dBTP, y lo
          recorta a la duración del video o la plantilla. En el iPhone: Guardar / Compartir → "Guardar en Archivos".
        </li>
        <li>
          <b>SFX</b>: genera whoosh, riser, impacto, glitch, pop, swoosh o beep, o usa tu biblioteca.
        </li>
        <li>
          <b>🎬 Video de referencia</b>: el video se ve arriba, sincronizado con el audio.
        </li>
      </ul>
    ),
  },
  {
    id: 'ia',
    titulo: 'Asistente de IA',
    cuerpo: (
      <ul className="tips">
        <li>
          Abre <b>✨ Asistente de IA</b>, escribe o toca 🎤 y pide lo que quieras en español: "haz que la voz suene
          clara", "baja la música 6 dB", "fade de salida de 3 segundos", "déjalo listo para TikTok".
        </li>
        <li>
          Sabe ajustar volumen, paneo, mute y solo, efectos con presets, fades, ducking, destino de exportación,
          normalizar, quitar ruido o silencios, marcadores y el maestro.
        </li>
        <li>
          Todo lo que hace queda como <b>un solo paso</b>: si no te gusta, Deshacer.
        </li>
        <li>
          Funciona en el PC con la Estación y Ollama abiertos (la IA corre en tu tarjeta de video).
        </li>
      </ul>
    ),
  },
  {
    id: 'atajos',
    titulo: 'Atajos (PC)',
    cuerpo: (
      <table className="keys">
        <tbody>
          {ATAJOS.map(([k, v]) => (
            <tr key={k}>
              <td>
                <kbd>{k}</kbd>
              </td>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    ),
  },
  {
    id: 'problemas',
    titulo: 'Si algo falla',
    cuerpo: (
      <ul className="tips">
        <li>
          <b>No suena en el iPhone</b>: revisa el interruptor de silencio (al costado) y el volumen.
        </li>
        <li>
          <b>No aparece la versión nueva</b>: cierra y abre la app dos veces.
        </li>
        <li>
          <b>"Sin espacio"</b>: exporta, guarda un respaldo y empieza un proyecto nuevo.
        </li>
        <li>
          <b>La Estación no conecta</b>: abre iniciar_estacion.bat y acepta el permiso de red local de Chrome.
        </li>
      </ul>
    ),
  },
];

export function Guide() {
  const [tema, setTema] = useState(TEMAS[0].id);
  const t = TEMAS.find((x) => x.id === tema)!;
  return (
    <div className="guide">
      <div className="guide-chips" role="tablist" aria-label="Temas de la guía">
        {TEMAS.map((x) => (
          <button key={x.id} role="tab" aria-selected={x.id === tema} className={x.id === tema ? 'on' : ''} onClick={() => setTema(x.id)}>
            {x.titulo}
          </button>
        ))}
      </div>
      <div role="tabpanel" aria-label={t.titulo}>
        {t.cuerpo}
      </div>
    </div>
  );
}
