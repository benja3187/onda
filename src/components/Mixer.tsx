import { useEffect, useRef } from 'react';
import { Master, Project, Track, groupColor } from '../project/model';
import { engine } from '../audio/engine';

/**
 * Mezclador: por pista volumen, paneo, mute, solo y medidor; y el maestro con limitador.
 * Los deslizadores cambian el sonido en vivo (`onPreview`) y entran al
 * historial al soltarlos (`onCommit`).
 */
interface Props {
  project: Project;
  selectedTrack: string | null;
  onPreview: (p: Project) => void;
  onCommit: (label: string) => void;
  onSelectTrack: (id: string) => void;
  onRemoveTrack: (id: string) => void;
}

const fmtDb = (db: number) => (db <= -60 ? '−∞' : `${db > 0 ? '+' : ''}${db.toFixed(1)}`);
const fmtPan = (p: number) => (Math.abs(p) < 0.02 ? 'C' : p < 0 ? `I${Math.round(-p * 100)}` : `D${Math.round(p * 100)}`);

/** Medidor: barra animada que lee el nivel del motor en cada cuadro (sin re-renderizar React). */
function useMeters(key: string) {
  const bars = useRef(new Map<string, HTMLDivElement>());
  const held = useRef(new Map<string, number>());
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const lv = engine.levels();
      for (const [id, el] of bars.current) {
        const v = id === 'master' ? lv.master : (lv.tracks.get(id) ?? 0);
        // Caída suave para que se pueda leer
        const shown = Math.max(v, (held.current.get(id) ?? 0) * 0.9);
        held.current.set(id, shown);
        const db = shown > 0 ? 20 * Math.log10(shown) : -60;
        const pct = Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
        el.style.width = `${pct}%`;
        el.classList.toggle('clip', shown >= 0.99);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [key]);
  return (id: string) => (el: HTMLDivElement | null) => {
    if (el) bars.current.set(id, el);
    else bars.current.delete(id);
  };
}

export function Mixer({ project, selectedTrack, onPreview, onCommit, onSelectTrack, onRemoveTrack }: Props) {
  const meterRef = useMeters(project.tracks.map((t) => t.id).join());

  const patchTrack = (t: Track, patch: Partial<Track>) =>
    onPreview({ ...project, tracks: project.tracks.map((x) => (x.id === t.id ? { ...x, ...patch } : x)) });
  const patchMaster = (patch: Partial<Master>) => onPreview({ ...project, master: { ...project.master, ...patch } });
  // Entra al historial al soltar (dedo, mouse o teclado)
  const commitOn = (label: string) => ({
    onPointerUp: () => onCommit(label),
    onKeyUp: () => onCommit(label),
    onBlur: () => onCommit(label),
  });

  return (
    <div className="mixer">
      {project.tracks.map((t) => (
        <div
          key={t.id}
          className={`mx-row${t.id === selectedTrack ? ' on' : ''}`}
          style={t.group ? { borderLeft: `4px solid ${groupColor(t.group)}` } : undefined}
          onClick={() => onSelectTrack(t.id)}
        >
          <div className="mx-top">
            <input
              className="mx-name"
              value={t.name}
              aria-label="Nombre de la pista"
              onChange={(e) => patchTrack(t, { name: e.target.value })}
              onBlur={() => onCommit('Renombrar pista')}
            />
            <button
              className={t.mute ? 'm on' : 'm'}
              aria-pressed={t.mute}
              aria-label={`Silenciar ${t.name}`}
              onClick={() => {
                patchTrack(t, { mute: !t.mute });
                onCommit(t.mute ? 'Activar pista' : 'Silenciar pista');
              }}
            >
              M
            </button>
            <button
              className={t.solo ? 's on' : 's'}
              aria-pressed={t.solo}
              aria-label={`Solo ${t.name}`}
              onClick={() => {
                patchTrack(t, { solo: !t.solo });
                onCommit(t.solo ? 'Quitar solo' : 'Solo');
              }}
            >
              S
            </button>
            <button
              className="mx-del"
              aria-label={`Eliminar ${t.name}`}
              onClick={(e) => {
                e.stopPropagation();
                onRemoveTrack(t.id);
              }}
            >
              🗑
            </button>
          </div>
          <div className="meter">
            <div ref={meterRef(t.id)} />
          </div>
          <label className="mx-ctl">
            <span>Vol</span>
            <input
              type="range"
              min={-60}
              max={12}
              step={0.5}
              value={t.gain}
              aria-label={`Volumen ${t.name}`}
              onChange={(e) => patchTrack(t, { gain: Number(e.target.value) })}
              onDoubleClick={() => {
                patchTrack(t, { gain: 0 });
                onCommit('Volumen de pista');
              }}
              {...commitOn('Volumen de pista')}
            />
            <b>{fmtDb(t.gain)} dB</b>
          </label>
          <label className="mx-ctl">
            <span>Pan</span>
            <input
              type="range"
              min={-1}
              max={1}
              step={0.02}
              value={t.pan}
              aria-label={`Paneo ${t.name}`}
              onChange={(e) => patchTrack(t, { pan: Number(e.target.value) })}
              onDoubleClick={() => {
                patchTrack(t, { pan: 0 });
                onCommit('Paneo');
              }}
              {...commitOn('Paneo')}
            />
            <b>{fmtPan(t.pan)}</b>
          </label>
        </div>
      ))}

      <div className="mx-row master">
        <div className="mx-top">
          <span className="mx-name">Maestro</span>
          <label className="check">
            <input
              type="checkbox"
              checked={project.master.limiter}
              onChange={(e) => {
                patchMaster({ limiter: e.target.checked });
                onCommit(e.target.checked ? 'Activar limitador' : 'Quitar limitador');
              }}
            />
            Limitador
          </label>
        </div>
        <div className="meter">
          <div ref={meterRef('master')} />
        </div>
        <label className="mx-ctl">
          <span>Vol</span>
          <input
            type="range"
            min={-60}
            max={12}
            step={0.5}
            value={project.master.gain}
            aria-label="Volumen maestro"
            onChange={(e) => patchMaster({ gain: Number(e.target.value) })}
            {...commitOn('Volumen maestro')}
          />
          <b>{fmtDb(project.master.gain)} dB</b>
        </label>
      </div>
    </div>
  );
}
