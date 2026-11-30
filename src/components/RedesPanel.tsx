import { useState } from 'react';
import { Project, Track, trackLength } from '../project/model';
import { editLane } from '../project/automation';
import { renderTrackRange } from '../project/render';
import { DUCK_DEFAULT, Loudness, duckingPoints } from '../redes/dsp';
import { analyzeSource } from '../automix/analyze';
import { getSource } from '../audio/sources';
import { SOCIAL } from '../redes/presets';
import type { BusyInfo } from './StationPanel';

/**
 * "Para redes": medidor de sonoridad (LUFS y pico real), ducking automático
 * (la música baja cuando hay voz) y grilla de beats para el imán.
 */
interface Props {
  project: Project;
  selectedTrack: Track | null;
  onEdit: (p: Project, label: string) => void;
  onMeasure: () => Promise<Loudness | null>;
  say: (msg: string, ms?: number) => void;
  setBusy: (b: BusyInfo | null) => void;
}

const f1 = (v: number) => (Number.isFinite(v) ? v.toFixed(1).replace('.', ',') : '−∞');

export function RedesPanel({ project, selectedTrack, onEdit, onMeasure, say, setBusy }: Props) {
  const voices = project.tracks.filter((t) => t.clips.length);
  const guess = voices.find((t) => /voz|voice|vocal/i.test(t.name)) ?? selectedTrack ?? voices[0];
  const [voiceId, setVoiceId] = useState<string>(guess?.id ?? '');
  const [depth, setDepth] = useState(DUCK_DEFAULT.depth);
  const [loud, setLoud] = useState<Loudness | null>(null);
  const preset = SOCIAL[project.social ?? 'none'];
  const voice = project.tracks.find((t) => t.id === voiceId) ?? guess;
  const music = project.tracks.filter((t) => t.id !== voice?.id && t.kind !== 'sfx' && t.clips.length);

  const applyDucking = () => {
    if (!voice || !music.length) return say('Hace falta una pista de voz y al menos una de música');
    setBusy({ label: 'Escuchando la voz…' });
    try {
      const ch = renderTrackRange(voice, 0, trackLength(voice), (id) => getSource(id)?.channels);
      const pts = duckingPoints(ch, project.sampleRate, { ...DUCK_DEFAULT, depth });
      if (!pts.length) return say('No se detectó voz en esa pista');
      let p = project;
      for (const m of music) p = editLane(p, m.id, { kind: 'volume' }, (l) => ({ ...l, points: pts, enabled: true }));
      onEdit(p, 'Ducking');
      say(`Ducking: la música baja ${depth} dB en ${pts.length / 4 >= 1 ? Math.round(pts.length / 4) : 1} tramos de voz (editable en 〽)`, 4500);
    } finally {
      setBusy(null);
    }
  };

  const detectGrid = async () => {
    const t = selectedTrack ?? project.tracks.find((x) => x.clips.length);
    const clip = t?.clips[0];
    if (!clip) return say('Elige una pista con música');
    setBusy({ label: 'Detectando el tempo…' });
    try {
      const a = await analyzeSource(clip.sourceId);
      const beat = a.beatLen;
      const downbeat = clip.position + (a.firstDownbeat - clip.srcStart);
      const bar = beat * 4;
      const offset = ((downbeat % bar) + bar) % bar;
      onEdit({ ...project, grid: { bpm: a.bpm, offset: Math.round(offset) } }, 'Grilla de beats');
      say(`Grilla a ${f1(a.bpm)} BPM: el imán ahora también pega a los beats`, 4000);
    } catch (e) {
      console.error(e);
      say('No se pudo detectar el tempo');
    } finally {
      setBusy(null);
    }
  };

  const ok = (cond: boolean) => (cond ? '✓' : '⚠');

  return (
    <div className="redes">
      <h4>Sonoridad</h4>
      <div className="st-row">
        <button onClick={async () => setLoud(await onMeasure())}>Medir la mezcla</button>
        {loud && (
          <span className="loud" role="status">
            {ok(Math.abs(loud.integrated - preset.lufs) <= 1)} <b>{f1(loud.integrated)} LUFS</b> integrado · corto plazo máx {f1(loud.shortTermMax)} ·{' '}
            {ok(loud.truePeak <= preset.ceiling)} pico real <b>{f1(loud.truePeak)} dBTP</b>
          </span>
        )}
      </div>
      <p className="muted hint">
        Para redes: alrededor de {preset.lufs} LUFS y pico real ≤ {preset.ceiling} dBTP. Elige el destino en "Exportar" y Onda lo ajusta al exportar.
      </p>

      <h4>Ducking (la música baja cuando hay voz)</h4>
      <div className="st-row">
        <label className="mx-ctl duck">
          <span>Voz</span>
          <select value={voice?.id ?? ''} onChange={(e) => setVoiceId(e.target.value)} aria-label="Pista de voz">
            {voices.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label className="mx-ctl duck">
          <span>Intensidad</span>
          <input type="range" min={3} max={24} step={1} value={depth} aria-label="Intensidad del ducking" onChange={(e) => setDepth(Number(e.target.value))} />
          <b>−{depth} dB</b>
        </label>
        <button className="primary-btn" onClick={applyDucking} disabled={!voice || !music.length}>
          Aplicar ducking
        </button>
      </div>
      <p className="muted hint">
        Baja {music.map((m) => m.name).join(', ') || 'la música'} cuando suena {voice?.name ?? 'la voz'}. Queda como automatización de volumen: se puede retocar.
      </p>

      <h4>Grilla de beats</h4>
      <div className="st-row">
        <button onClick={detectGrid}>Detectar tempo de {selectedTrack?.name ?? 'la pista'}</button>
        {project.grid && (
          <>
            <span className="muted">{f1(project.grid.bpm)} BPM</span>
            <button onClick={() => onEdit({ ...project, grid: undefined }, 'Quitar grilla')}>Quitar grilla</button>
          </>
        )}
      </div>
      <p className="muted hint">Con la grilla y el imán 🧲, los clips y SFX se pegan a los beats.</p>
    </div>
  );
}
