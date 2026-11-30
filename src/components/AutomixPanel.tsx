import { useRef, useState } from 'react';
import { Project } from '../project/model';
import { Analysis } from '../automix/analysis';
import { analyzeSource } from '../automix/analyze';
import {
  DEFAULT_OPTIONS,
  MixOptions,
  MixPlan,
  STYLES,
  Song,
  Style,
  autoOrder,
  buildMixProject,
  instrumentalFrom,
  needsInstrumental,
  planMix,
} from '../automix/mix';
import * as st from '../station/client';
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
  /** Source instrumental (sin voz) hecho con la Estación. */
  instrumental?: string;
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
  // Instrumentales ya separados (id de la canción → source), sobreviven a reordenar
  const instrumentals = useRef(new Map<string, string>());
  const cancelSep = useRef(false);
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

  /**
   * Versión instrumental de cada canción que sale en una transición "sin voz":
   * la Estación separa la canción (4 stems, rápido) y se suman todos menos la voz.
   * Sin Estación devuelve las canciones tal cual (el mix atenúa la voz con EQ).
   */
  const withInstrumentals = async (songs: Song[], p: MixPlan): Promise<Song[]> => {
    const need = [...new Set(p.transitions.filter((t) => needsInstrumental(t.style)).map((t) => t.from))].filter(
      (i) => !songs[i].instrumental && !instrumentals.current.has(songs[i].id),
    );
    if (need.length) {
      try {
        await st.salud();
      } catch {
        say('Estación PC no conectada: en "Sin voz" la voz se atenúa con EQ. Abre iniciar_estacion.bat para quitarla.', 6000);
        return songs;
      }
      cancelSep.current = false;
      const cancel = () => {
        cancelSep.current = true;
      };
      for (const [k, i] of need.entries()) {
        const song = songs[i];
        const src = getSource(song.id)!;
        const label = `Quitando la voz ${k + 1} de ${need.length}: ${song.name}`;
        setBusy({ label: `${label}…`, progress: k / need.length, cancel });
        const res = await st.separarYEsperar(
          st.wavDe(src.channels, sr, 0, src.channels[0].length),
          'rapido4',
          song.name,
          (t) =>
            setBusy({
              label: `${label} · ${t.estado === 'en_cola' ? 'en cola' : t.mensaje}`,
              progress: (k + t.progreso * 0.9) / need.length,
              cancel,
            }),
          () => cancelSep.current,
        );
        setBusy({ label: `${label} · trayendo los stems…`, progress: (k + 0.95) / need.length });
        const stems: { nombre: string; channels: Float32Array[] }[] = [];
        for (const x of res.stems) {
          if (/^voz$/i.test(x.nombre)) continue;
          const buf = await st.archivo(x.archivo);
          stems.push({ nombre: x.nombre, channels: await decodeFile(new File([buf], `${x.nombre}.wav`, { type: 'audio/wav' })) });
        }
        const inst = addSource(`${song.name} (instrumental)`, sr, instrumentalFrom(stems, src.channels[0].length));
        instrumentals.current.set(song.id, inst.id);
      }
      setItems((cur) => cur.map((it) => (instrumentals.current.has(it.id) ? { ...it, instrumental: instrumentals.current.get(it.id) } : it)));
    }
    return songs.map((x) => (instrumentals.current.has(x.id) ? { ...x, instrumental: instrumentals.current.get(x.id) } : x));
  };

  /** Ajusta el tempo de las canciones que lo necesitan (una sola vez por factor) y arma el proyecto. */
  const build = async (songs0: Song[], overrides: Record<number, Style>) => {
    const t0 = performance.now();
    const mixOpt = { ...opt, styleOverrides: overrides };
    const songs = await withInstrumentals(songs0, planMix(songs0, mixOpt));
    const p = planMix(songs, mixOpt);
    // Factor de tempo de cada source: la canción y su instrumental se ajustan igual
    const rateOf = new Map<string, number>();
    for (const [i, pl] of p.placements.entries()) {
      rateOf.set(pl.songId, pl.rate);
      if (songs[i].instrumental) rateOf.set(songs[i].instrumental!, pl.rate);
    }
    const todo = [...rateOf].filter(([id, r]) => r !== 1 && !stretched.current.has(`${id}@${r.toFixed(5)}`));
    for (const [i, [id, rate]] of todo.entries()) {
      const s = getSource(id)!;
      setBusy({ label: `Ajustando tempo ${i + 1} de ${todo.length}: ${s.name}…`, progress: i / todo.length });
      const out = await timeStretch(s.channels, sr, rate);
      const ns = addSource(`${s.name} (${p.bpm.toFixed(1)} BPM)`, sr, out);
      stretched.current.set(`${id}@${rate.toFixed(5)}`, { sourceId: ns.id, length: ns.channels[0].length });
    }
    setBusy(null);
    const proj = buildMixProject(project, songs, p, (id) => {
      const rate = rateOf.get(id) ?? 1;
      if (rate !== 1) return stretched.current.get(`${id}@${rate.toFixed(5)}`)!;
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
                {it.instrumental ? ' · sin voz lista' : ''}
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
                  say(e instanceof Error && e.message ? `No se pudo crear el mix: ${e.message}` : 'No se pudo crear el mix', 6000);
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
                    build(plan.songs, overrides).catch((e) => {
                      console.error(e);
                      setBusy(null);
                      say(e instanceof Error && e.message ? `No se pudo regenerar: ${e.message}` : 'No se pudo regenerar', 6000);
                    });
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
      <p className="muted hint">
        «Sin voz (stems)»: la Estación PC quita la voz de la canción que sale, así no se pisan dos voces. Sin la Estación
        (o en el iPhone), la voz se atenúa con EQ.
      </p>
    </div>
  );
}
