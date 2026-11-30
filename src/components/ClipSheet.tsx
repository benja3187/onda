import { useState } from 'react';
import { Clip, Project, clipLength } from '../project/model';
import { updateClip } from '../project/ops';
import { getSource } from '../audio/sources';

/**
 * Panel inferior con las acciones del clip seleccionado. No tapa la línea de
 * tiempo con un fondo oscuro: se puede seguir moviendo el clip con el panel abierto.
 */
interface Props {
  project: Project;
  clip: Clip;
  onPreview: (p: Project) => void;
  onCommit: (label: string) => void;
  onSplit: () => void;
  /** Cambia el tempo del clip sin cambiar el tono (1 = igual, 1.25 = 25 % más rápido). */
  onTempo: (rate: number) => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onClose: () => void;
}

const fmtSec = (samples: number, sr: number) => `${(samples / sr).toFixed(2)} s`;

export function ClipSheet({ project, clip, onPreview, onCommit, onSplit, onTempo, onDuplicate, onRemove, onClose }: Props) {
  const [tempo, setTempo] = useState(100);
  const sr = project.sampleRate;
  const len = clipLength(clip);
  // Fades: hasta la mitad del clip o 10 s
  const maxFade = Math.min(Math.floor(len / 2), sr * 10);
  const set = (patch: Partial<Clip>) => onPreview(updateClip(project, clip.id, (c) => ({ ...c, ...patch })));
  const commitOn = (label: string) => ({
    onPointerUp: () => onCommit(label),
    onKeyUp: () => onCommit(label),
    onBlur: () => onCommit(label),
  });

  return (
    <div className="clipsheet" role="dialog" aria-label="Clip seleccionado">
      <div className="cs-head">
        <b className="cs-title">{getSource(clip.sourceId)?.name ?? 'Clip'}</b>
        <span className="muted">{fmtSec(len, sr)}</span>
        <button onClick={onClose} aria-label="Cerrar panel del clip">✕</button>
      </div>
      <label className="mx-ctl">
        <span>Ganancia</span>
        <input
          type="range"
          min={-24}
          max={12}
          step={0.5}
          value={clip.gain}
          aria-label="Ganancia del clip"
          onChange={(e) => set({ gain: Number(e.target.value) })}
          {...commitOn('Ganancia del clip')}
        />
        <b>
          {clip.gain > 0 ? '+' : ''}
          {clip.gain.toFixed(1)} dB
        </b>
      </label>
      <label className="mx-ctl">
        <span>Fade in</span>
        <input
          type="range"
          min={0}
          max={maxFade}
          step={Math.max(1, Math.round(sr / 100))}
          value={Math.min(clip.fadeIn, maxFade)}
          aria-label="Fade in del clip"
          onChange={(e) => set({ fadeIn: Number(e.target.value) })}
          {...commitOn('Fade in del clip')}
        />
        <b>{fmtSec(clip.fadeIn, sr)}</b>
      </label>
      <label className="mx-ctl">
        <span>Fade out</span>
        <input
          type="range"
          min={0}
          max={maxFade}
          step={Math.max(1, Math.round(sr / 100))}
          value={Math.min(clip.fadeOut, maxFade)}
          aria-label="Fade out del clip"
          onChange={(e) => set({ fadeOut: Number(e.target.value) })}
          {...commitOn('Fade out del clip')}
        />
        <b>{fmtSec(clip.fadeOut, sr)}</b>
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={clip.fadeCurve === 'linear'}
          onChange={(e) => {
            set({ fadeCurve: e.target.checked ? 'linear' : 'equalPower' });
            onCommit('Curva de fade');
          }}
        />
        Fades lineales (si no: igual potencia, más naturales)
      </label>
      <div className="mx-ctl tempo">
        <span>Tempo</span>
        <input
          type="range"
          min={50}
          max={200}
          step={1}
          value={tempo}
          aria-label="Tempo del clip"
          onChange={(e) => setTempo(Number(e.target.value))}
        />
        <button disabled={tempo === 100} onClick={() => onTempo(tempo / 100)} title="Cambia la velocidad sin cambiar el tono">
          {tempo} % ✓
        </button>
      </div>
      <div className="grid">
        <button className="tool" onClick={onSplit}>
          <span className="ico">⟂</span>
          <span>Dividir</span>
        </button>
        <button className="tool" onClick={onDuplicate}>
          <span className="ico">⧺</span>
          <span>Duplicar</span>
        </button>
        <button className="tool" onClick={onRemove}>
          <span className="ico">🗑</span>
          <span>Eliminar</span>
        </button>
      </div>
    </div>
  );
}
