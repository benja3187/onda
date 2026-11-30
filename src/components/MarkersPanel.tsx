import { Project } from '../project/model';
import { addMarker, removeMarker, renameMarker } from '../project/ops';

/** Lista de marcadores: renombrar, saltar y quitar. */
interface Props {
  project: Project;
  cursor: number;
  onEdit: (p: Project, label: string) => void;
  onPreview: (p: Project) => void;
  onCommit: (label: string) => void;
  onJump: (pos: number) => void;
}

const fmt = (samples: number, sr: number) => {
  const t = Math.max(0, samples / sr);
  const m = Math.floor(t / 60);
  return `${m}:${(t - m * 60).toFixed(2).padStart(5, '0')}`;
};

export function MarkersPanel({ project, cursor, onEdit, onPreview, onCommit, onJump }: Props) {
  return (
    <div className="markers">
      {project.markers.length === 0 && <p className="muted hint">Sin marcadores. Agrega uno en el cursor con ◆ o la tecla M.</p>}
      {project.markers.map((m) => (
        <div key={m.id} className="mk-row">
          <button aria-label={`Ir a ${m.name}`} onClick={() => onJump(m.position)}>
            ⇥
          </button>
          <input
            value={m.name}
            aria-label="Nombre del marcador"
            onChange={(e) => onPreview(renameMarker(project, m.id, e.target.value))}
            onBlur={() => onCommit('Renombrar marcador')}
          />
          <span className="muted mk-time">{fmt(m.position, project.sampleRate)}</span>
          <button aria-label={`Quitar ${m.name}`} onClick={() => onEdit(removeMarker(project, m.id), 'Quitar marcador')}>
            🗑
          </button>
        </div>
      ))}
      <button onClick={() => onEdit(addMarker(project, cursor), 'Agregar marcador')}>◆ Marcador en el cursor</button>
    </div>
  );
}
