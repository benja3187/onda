import { useRef, useState } from 'react';
import { Project } from '../project/model';
import { Analysis } from '../automix/analysis';
import { analyzeSource } from '../automix/analyze';
import { DEFAULT_OPTIONS, MixOptions, MixPlan, STYLES, Song, Style, autoOrder, buildMixProject, planMix } from '../automix/mix';
import { addSource, getSource } from '../audio/sources';
import { decodeFile } from '../audio/engine';
import { timeStretch } from '../audio/stretch';
import type { BusyInfo } from './StationPanel';

/**
 * Automix: cargar canciones, analizarlas (BPM, tonalidad, sonoridad), ordenarlas
 * y crear el mix con transiciones en el beat. El resultado son pistas, clips y
 * automatizaciones normales: todo se puede editar a mano después.
 */
interface Props {
  project: Project;
  onApply: (p: Project, label: string) => void;
  onListen: (from: number, to: number) => void;
  say: (msg: string, ms?: number) => void;
  setBusy: (b: BusyInfo | null) => void;
}

interface Item {
  id: string;
  name: string;
  analysis: Analysis | null;
  error?: string;
}

const fmtTime = (samples: number, sr: number) => {
  const t = samples / sr;
  return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
};

export function AutomixPanel({ project, onApply, onListen, say, setBusy }: Props) {
  const [items, setItems] = useState<Item[]>([]);
  const [opt, setOpt] = useState<MixOptions>(DEFAULT_OPTIONS);
  const [plan, setPlan] = useState<{ plan: MixPlan; songs: Song[]; overrides: Record<number, Style> } | null>(null);
  const fileIn = useRef<HTMLInputElement>(null);
  // Canciones ya ajustadas de tempo (id@factor → source), para regenerar rápido
  const stretched = useRef(new Map<string, { sourceId: string; length: number }>());
  const sr = project.sampleRate;

  const analyzeAll = async (list: Item[]) => {
    const out = [...list];
    for (const [i, it] of out.entries()) {
      if (it.analysis) continue;
      setBusy({ label: `Analizando ${i + 1} de ${out.length}: ${it.name}…`, progress: i / out.length });
      try {
        out[i] = { ...it, analysis: await analyzeSource(it.id) };
      } catch (e) {
        out[i] = { ...it, error: e instanceof Error ? e.message : 'No se pudo analizar' };
      }
      setItems([...out]);
    }
    setBusy(null);
  };

  const addFiles = async (files: FileList | null) => {
    const list = files ? Array.from(files) : [];
    if (!list.length) return;
    const added: Item[] = [];
    for (const [i, f] of list.entries()) {
      setBusy({ label: `Abriendo ${i + 1} de ${list.length}…`, progress: i / list.length });
      try {
        const s = addSource(f.name, sr, await decodeFile(f));
        added.push({ id: s.id, name: f.name.replace(/\.[^.]+$/, ''), analysis: null });
      } catch {
        say(`No pude leer ${f.name}`);
      }
    }
    const next = [...items, ...added];
    setItems(next);
    setPlan(null);
    await analyzeAll(next);
  };

  const fromProject = async () => {
    const seen = new Set(items.map((i) => i.id));
    const next = [...items];
    for (const t of project.tracks) {
      const c = t.clips[0];
      if (!c || seen.has(c.sourceId) || !getSource(c.sourceId)) continue;
      seen.add(c.sourceId);
      next.push({ id: c.sourceId, name: t.name, analysis: null });
    }
    setItems(next);
    setPlan(null);
    await analyzeAll(next);
  };

  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= items.length) return;
    const n = [...items];
    [n[i], n[j]] = [n[j], n[i]];
    setItems(n);
    setPlan(null);
  };

  const ready = items.filter((i): i is Item & { analysis: Analysis } => !!i.analysis);

  /** Ajusta el tempo de las canciones que lo necesitan (una sola vez por factor) y arma el proyecto. */
  const build = async (songs: Song[], overrides: Record<number, Style>) => {
    const t0 = performance.now();
    const p = planMix(songs, { ...opt, styleOverrides: overrides });
    const todo = p.placements.filter((pl) => pl.rate !== 1 && !stretched.current.has(`${pl.songId}@${pl.rate.toFixed(5)}`));
    for (const [i, pl] of todo.entries()) {
      const s = getSource(pl.songId)!;
      setBusy({ label: `Ajustando tempo ${i + 1} de ${todo.length}: ${songs.find((x) => x.id === pl.songId)?.name}…`, progress: i / todo.length });
      const out = await timeStretch(s.channels, sr, pl.rate);
      const ns = addSource(`${s.name} (${(p.bpm).toFixed(1)} BPM)`, sr, out);
      stretched.current.set(`${pl.songId}@${pl.rate.toFixed(5)}`, { sourceId: ns.id, length: ns.channels[0].length });
    }
    setBusy(null);
    const proj = buildMixProject(project, songs, p, (id) => {
      const pl = p.placements.find((x) => x.songId === id)!;
      if (pl.rate !== 1) return stretched.current.get(`${id}@${pl.rate.toFixed(5)}`)!;
      return { sourceId: id, length: getSource(id)!.channels[0].length };
    });
    onApply(proj, 'Automix');
    setPlan({ plan: p, songs, overrides });
    say(`Mix de ${songs.length} canciones a ${p.bpm.toFixed(1)} BPM en ${((performance.now() - t0) / 1000).toFixed(1)} s`, 4000);
  };

  return (
    <div className="automix">
      <div className="st-row">
        <button onClick={() => fileIn.current?.click()}>+ Canciones</button>
        <button onClick={fromProject} disabled={!project.tracks.length}>
          Usar las pistas del proyecto
        </button>
        <input
          ref={fileIn}
          type="file"
          accept="audio/*,video/*"
          multiple
          hidden
          data-testid="automix-in"
          onChange={(e) => {
            addFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      {items.length > 0 && (
        <ol className="am-list">
          {items.map((it, i) => (
            <li key={it.id}>
              <span className="am-name" title={it.name}>
                {it.name}
              </span>
              <span className="muted am-info">
                {it.analysis
                  ? `${it.analysis.bpm.toFixed(1)} BPM · ${it.analysis.camelot} · ${it.analysis.lufs.toFixed(0)} LUFS · ${fmtTime(it.analysis.length, it.analysis.sampleRate)}`
                  : (it.error ?? 'analizando…')}
              </span>
              <button onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Subir ${it.name}`}>
                ↑
              </button>
              <button onClick={() => move(i, 1)} disabled={i === items.length - 1} aria-label={`Bajar ${it.name}`}>
                ↓
              </button>
              <button
                onClick={() => {
                  setItems(items.filter((x) => x.id !== it.id));
                  setPlan(null);
                }}
                aria-label={`Quitar ${it.name}`}
              >
                ✕
              </button>
            </li>
          ))}
        </ol>
      )}

      {ready.length >= 2 && (
        <>
          <div className="am-opts">
            <label>
              Estilo
              <select value={opt.style} onChange={(e) => setOpt({ ...opt, style: e.target.value as Style })} aria-label="Estilo de transición">
                {Object.entries(STYLES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Compases
              <select value={opt.bars} onChange={(e) => setOpt({ ...opt, bars: Number(e.target.value) as 4 | 8 | 16 })} aria-label="Compases de transición">
                <option value={4}>4</option>
                <option value={8}>8</option>
                <option value={16}>16</option>
              </select>
            </label>
            <label>
              Tempo máx.
              <select value={opt.maxTempoDiff} onChange={(e) => setOpt({ ...opt, maxTempoDiff: Number(e.target.value) })} aria-label="Diferencia máxima de tempo">
                <option value={0.04}>± 4 %</option>
                <option value={0.08}>± 8 %</option>
                <option value={0.12}>± 12 %</option>
              </select>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={opt.targetLufs != null}
                onChange={(e) => setOpt({ ...opt, targetLufs: e.target.checked ? -14 : null })}
              />
              Igualar volumen (−14 LUFS)
            </label>
          </div>
          <div className="st-row">
            <button
              onClick={() => {
                const order = autoOrder(ready.map((r) => ({ id: r.id, name: r.name, analysis: r.analysis })));
                setItems([...order.map((s) => items.find((x) => x.id === s.id)!), ...items.filter((x) => !x.analysis)]);
                setPlan(null);
              }}
            >
              Ordenar automático
            </button>
            <button
              className="primary-btn"
              onClick={() => {
                if (project.tracks.some((t) => t.clips.length) && !window.confirm('El mix reemplaza las pistas del proyecto (puedes deshacerlo). ¿Seguir?')) return;
                build(
                  ready.map((r) => ({ id: r.id, name: r.name, analysis: r.analysis })),
                  {},
                ).catch((e) => {
                  console.error(e);
                  setBusy(null);
                  say('No se pudo crear el mix');
                });
              }}
            >
              Crear mix
            </button>
          </div>
        </>
      )}

      {plan && (
        <ol className="am-trans">
          {plan.plan.transitions.map((t, i) => (
            <li key={i}>
              <div>
                <b>
                  {plan.songs[t.from].name} → {plan.songs[t.to].name}
                </b>
                <span className="muted">
                  {' '}
                  · {fmtTime(t.start, sr)} · {t.bars} compases {t.keyOk ? '' : '· ⚠ tonalidad'}
                </span>
              </div>
              {t.notes.map((n) => (
                <p key={n} className="muted hint">
                  {n}
                </p>
              ))}
              <div className="st-row">
                <select
                  value={t.style}
                  aria-label={`Estilo de la transición ${i + 1}`}
                  onChange={(e) => {
                    const overrides = { ...plan.overrides, [i]: e.target.value as Style };
                    build(plan.songs, overrides).catch(() => say('No se pudo regenerar'));
                  }}
                >
                  {Object.entries(STYLES).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
                <button
                  onClick={() => {
                    const bar = (60 / plan.plan.bpm) * 4 * sr;
                    onListen(Math.max(0, t.start - 4 * bar), t.end + 4 * bar);
                  }}
                >
                  ▶ Escuchar
                </button>
              </div>
            </li>
          ))}
        </ol>
      )}
      <p className="muted hint">
        El mix queda como pistas, clips y automatizaciones normales: puedes mover, recortar y retocar todo a mano.
      </p>
    </div>
  );
}
