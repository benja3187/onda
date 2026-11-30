import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { Waveform } from './components/Waveform';
import { engine, decodeFile, resampleChannels } from './audio/engine';
import {
  compact,
  insertAt,
  removeRange,
  replaceRange,
  sliceRange,
  splitAt,
  totalLength,
  referencedSourceIds,
} from './audio/timeline';
import { addSource, fullSegment, pruneSources, renderSegments } from './audio/sources';
import * as fx from './audio/process';
import { CancelledError, encodeInWorker, fxInWorker } from './audio/jobs';
import { decodeErrorMessage } from './audio/formats';
import { initialState, reducer } from './state/history';
import { clearAll, loadProject, requestPersistence, saveErrorMessage, saveProject } from './state/persist';

/** iPhone/iPad (los iPad nuevos se presentan como Mac con pantalla táctil). */
const isIOS =
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** Trabajo en curso: bloquea la interfaz y muestra progreso (0..1) y "Cancelar" si se puede. */
interface Busy {
  label: string;
  progress?: number;
  cancel?: () => void;
}

const fmt = (samples: number, sr: number) => {
  const t = Math.max(0, samples / sr);
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
};

export default function App() {
  const [st, dispatch] = useReducer(reducer, initialState);
  const [name, setName] = useState('Mi proyecto');
  const [viewStart, setViewStart] = useState(0);
  const [spp, setSpp] = useState(1000); // muestras por píxel
  const [width, setWidth] = useState(300);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState<Busy | null>(null);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const [toast, setToast] = useState<string | null>(null);
  const [exportSel, setExportSel] = useState(false);
  /** Archivo exportado esperando que el usuario toque "Guardar / Compartir" (iPhone). */
  const [ready, setReady] = useState<File | null>(null);
  const fileIn = useRef<HTMLInputElement>(null);
  const appendIn = useRef<HTMLInputElement>(null);
  const loaded = useRef(false);

  const sr = engine.sampleRate;
  const total = totalLength(st.segments);
  const hasAudio = total > 0;
  const sel = st.sel && st.sel[1] - st.sel[0] > 0 ? st.sel : null;

  const say = (msg: string, ms = 2200) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), ms);
  };

  // ---------- Vista ----------
  const fitAll = useCallback(
    (len = total) => {
      if (len <= 0) return;
      setViewStart(0);
      setSpp(Math.max(1, len / width));
    },
    [total, width],
  );

  const clampView = (start: number, s = spp) =>
    Math.max(0, Math.min(start, Math.max(0, total - width * s * 0.5)));

  const zoom = (factor: number, anchor = st.cursor) => {
    const maxSpp = Math.max(1, (total / width) * 1.2);
    const next = Math.max(1, Math.min(maxSpp, spp * factor));
    const ax = (anchor - viewStart) / spp;
    setSpp(next);
    setViewStart(clampView(anchor - ax * next, next));
  };

  // ---------- Desbloquear audio en iPhone ----------
  // iOS solo deja arrancar Web Audio dentro de un toque: lo intentamos en el primer
  // toque/tecla de cualquier parte de la app, no solo al apretar "Reproducir".
  useEffect(() => {
    const evs = ['pointerdown', 'touchend', 'keydown'] as const;
    const onFirst = () => {
      engine.unlock().then(
        () => {
          if (engine.ctx.state === 'running') evs.forEach((ev) => window.removeEventListener(ev, onFirst, true));
        },
        () => {},
      );
    };
    evs.forEach((ev) => window.addEventListener(ev, onFirst, true));
    return () => evs.forEach((ev) => window.removeEventListener(ev, onFirst, true));
  }, []);

  // Aviso único en iPhone sobre el interruptor de silencio
  const [muteTip, setMuteTip] = useState(false);
  useEffect(() => {
    if (!isIOS || !hasAudio) return;
    try {
      if (localStorage.getItem('onda.muteTip')) return;
      localStorage.setItem('onda.muteTip', '1');
    } catch {
      /* almacenamiento bloqueado: igual mostramos el aviso */
    }
    setMuteTip(true);
  }, [hasAudio]);

  // ---------- Carga inicial ----------
  useEffect(() => {
    requestPersistence();
    engine.onEnded = () => setPlaying(false);
    setBusy({ label: 'Abriendo proyecto…' });
    loadProject(engine.sampleRate, resampleChannels)
      .then((res) => {
        if (!res) return;
        const { doc, resampledFrom } = res;
        if (doc.segments.length) {
          dispatch({ type: 'load', segments: doc.segments });
          setName(doc.name);
          const len = totalLength(doc.segments);
          setSpp(Math.max(1, len / Math.max(300, window.innerWidth - 32)));
        }
        if (resampledFrom) {
          const k = (r: number) => `${(r / 1000).toLocaleString('es')} kHz`;
          say(`Proyecto convertido de ${k(resampledFrom)} a ${k(engine.sampleRate)}`, 4000);
        }
      })
      .catch((e) => {
        console.error(e);
        say('No se pudo abrir el proyecto guardado', 5000);
      })
      .finally(() => {
        loaded.current = true;
        setBusy(null);
      });
  }, []);

  // ---------- Autoguardado ----------
  useEffect(() => {
    if (!loaded.current) return;
    const t = window.setTimeout(() => {
      // Lo que se conserva: lo que suena ahora, lo que se puede deshacer/rehacer y el portapapeles.
      const keep = referencedSourceIds([
        st.segments,
        st.clipboard,
        ...st.past.map((h) => h.segments),
        ...st.future.map((h) => h.segments),
      ]);
      for (const id of pruneSources(keep)) engine.forget(id);
      saveProject({ version: 1, name, segments: st.segments, sampleRate: sr }, keep).catch(async (e) => {
        console.error(e);
        say(await saveErrorMessage(e), 6000);
      });
    }, 800);
    return () => window.clearTimeout(t);
  }, [st.segments, st.past, st.future, st.clipboard, name, sr]);

  // ---------- Importar ----------
  const importFiles = async (fileList: FileList | null, mode: 'replace' | 'append') => {
    // Copiar antes de cualquier await: el FileList se vacía al resetear el <input>.
    const files = fileList ? Array.from(fileList) : [];
    if (!files.length) return;
    await engine.unlock().catch(() => {});
    setBusy({ label: 'Importando…' });
    try {
      let segs = mode === 'replace' ? [] : st.segments;
      const errors: string[] = [];
      // Si un archivo falla, se importan los demás y se explica cuál falló y por qué.
      for (const [i, f] of files.entries()) {
        if (files.length > 1) setBusy({ label: `Importando ${i + 1} de ${files.length}…` });
        try {
          const ch = await decodeFile(f);
          const src = addSource(f.name, sr, ch);
          segs = [...segs, fullSegment(src)];
          if (mode === 'replace' && segs.length === 1) setName(f.name.replace(/\.[^.]+$/, ''));
        } catch (e) {
          console.error(e);
          errors.push(decodeErrorMessage(f.name, f.type, isIOS));
        }
      }
      const added = files.length - errors.length;
      if (added > 0) {
        dispatch({
          type: 'edit',
          label: mode === 'replace' ? 'Importar' : 'Agregar al final',
          segments: segs,
          cursor: 0,
          sel: null,
        });
        const len = totalLength(segs);
        setViewStart(0);
        setSpp(Math.max(1, len / width));
      }
      if (errors.length) say(errors.join('\n'), 6000);
      else say(mode === 'replace' ? 'Audio importado' : 'Audio agregado al final');
    } finally {
      setBusy(null);
    }
  };

  // ---------- Edición ----------
  const need = (cond: unknown, msg: string) => {
    if (!cond) say(msg);
    return !!cond;
  };

  const doCopy = () => {
    if (!need(sel, 'Selecciona una parte primero')) return;
    dispatch({ type: 'clipboard', segs: sliceRange(st.segments, sel![0], sel![1]) });
    say('Copiado');
  };

  const doCut = () => {
    if (!need(sel, 'Selecciona una parte primero')) return;
    const [a, b] = sel!;
    dispatch({ type: 'clipboard', segs: sliceRange(st.segments, a, b) });
    dispatch({ type: 'edit', label: 'Cortar', segments: compact(removeRange(st.segments, a, b)), cursor: a, sel: null });
  };

  const doDelete = () => {
    if (!need(sel, 'Selecciona una parte primero')) return;
    const [a, b] = sel!;
    dispatch({ type: 'edit', label: 'Eliminar', segments: compact(removeRange(st.segments, a, b)), cursor: a, sel: null });
  };

  const doPaste = () => {
    if (!need(st.clipboard?.length, 'No hay nada copiado')) return;
    const clip = st.clipboard!;
    const len = totalLength(clip);
    if (sel) {
      dispatch({ type: 'edit', label: 'Pegar (reemplazar)', segments: compact(replaceRange(st.segments, sel[0], sel[1], clip)), cursor: sel[0] + len, sel: [sel[0], sel[0] + len] });
    } else {
      dispatch({ type: 'edit', label: 'Pegar', segments: compact(insertAt(st.segments, st.cursor, clip)), cursor: st.cursor + len, sel: [st.cursor, st.cursor + len] });
    }
  };

  const doTrim = () => {
    if (!need(sel, 'Selecciona lo que quieres conservar')) return;
    dispatch({ type: 'edit', label: 'Recortar', segments: sliceRange(st.segments, sel![0], sel![1]), cursor: 0, sel: null });
    setViewStart(0);
    setSpp(Math.max(1, (sel![1] - sel![0]) / width));
  };

  const doSplit = () => {
    if (!need(st.cursor > 0 && st.cursor < total, 'Pon el cursor donde quieres dividir')) return;
    dispatch({ type: 'edit', label: 'Dividir', segments: splitAt(st.segments, st.cursor) });
  };

  const doDuplicate = () => {
    if (!need(sel, 'Selecciona una parte primero')) return;
    const clip = sliceRange(st.segments, sel![0], sel![1]);
    const len = sel![1] - sel![0];
    dispatch({ type: 'edit', label: 'Duplicar', segments: compact(insertAt(st.segments, sel![1], clip)), sel: [sel![1], sel![1] + len], cursor: sel![1] });
  };

  /** Aplica un proceso a la selección (o a todo si no hay selección). */
  const applyFx = async (label: string, spec: fx.FxSpec) => {
    if (!need(hasAudio, 'Importa un audio primero')) return;
    const [a, b] = sel ?? [0, total];
    const input = renderSegments(sliceRange(st.segments, a, b));
    let out: Float32Array[];
    // Trozos cortos: directo (más rápido que arrancar un worker). Largos: en el worker.
    if (b - a < sr * 10) out = fx.fxFromSpec(spec)(input, sr);
    else {
      const job = fxInWorker(input, sr, spec);
      setBusy({ label: `${label}…`, cancel: job.cancel });
      try {
        out = await job.promise;
      } catch (e) {
        if (!(e instanceof CancelledError)) {
          console.error(e);
          say(`No se pudo aplicar ${label}`);
        }
        return;
      } finally {
        setBusy(null);
      }
    }
    const src = addSource(`${label}`, sr, out);
    dispatch({ type: 'edit', label, segments: compact(replaceRange(st.segments, a, b, [fullSegment(src)])), sel: sel ? [a, a + out[0].length] : null });
    say(sel ? `${label} aplicado a la selección` : `${label} aplicado a todo`);
  };

  // ---------- Reproducción ----------
  const togglePlay = async () => {
    if (engine.playing) {
      const pos = engine.position();
      engine.stop(false);
      setPlaying(false);
      if (!sel) dispatch({ type: 'cursor', pos: Math.round(pos) });
      return;
    }
    if (!hasAudio) return;
    const from = sel ? sel[0] : st.cursor >= total ? 0 : st.cursor;
    await engine.play(st.segments, from, sel ? sel[1] : undefined);
    setPlaying(true);
  };

  // Seguir el cabezal cuando sale de la vista
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      const pos = engine.position();
      const viewEnd = viewStart + width * spp;
      if (pos > viewEnd || pos < viewStart) setViewStart(clampView(pos - width * spp * 0.1));
    }, 200);
    return () => window.clearInterval(id);
  });

  // Si cambia la edición mientras suena, detener
  useEffect(() => {
    if (engine.playing) {
      engine.stop(false);
      setPlaying(false);
    }
  }, [st.segments]);

  // ---------- Exportar ----------
  const doExport = async (kind: 'wav' | 'mp3') => {
    if (!need(hasAudio, 'No hay audio para exportar')) return;
    const range = exportSel && sel ? sel : [0, total];
    const ch = renderSegments(sliceRange(st.segments, range[0], range[1]));
    const label = kind === 'mp3' ? 'Creando MP3…' : 'Creando WAV…';
    const job = encodeInWorker(kind, ch, sr, (p) => setBusy((b) => (b ? { ...b, progress: p } : b)));
    setBusy({ label, progress: 0, cancel: job.cancel });
    try {
      const blob = await job.promise;
      const fname = `${name || 'onda'}${exportSel && sel ? ' (selección)' : ''}.${kind}`;
      const file = new File([blob], fname, { type: blob.type });
      // En iPhone/iPad, share() exige un toque reciente: como ya pasaron varios await,
      // mostramos un panel con un botón que el usuario toca para compartir.
      if (isIOS && navigator.canShare?.({ files: [file] })) setReady(file);
      else downloadFile(file);
    } catch (e) {
      if (e instanceof CancelledError) say('Exportación cancelada');
      else {
        console.error(e);
        say('No se pudo exportar');
      }
    } finally {
      setBusy(null);
    }
  };

  const shareReady = async () => {
    if (!ready) return;
    try {
      await navigator.share({ files: [ready], title: ready.name });
      setReady(null);
    } catch (e) {
      // AbortError = el usuario cerró el menú; dejamos el panel abierto para reintentar.
      if ((e as DOMException)?.name !== 'AbortError') {
        console.error(e);
        say('No se pudo compartir. Prueba "Descargar".');
      }
    }
  };

  const doNew = async () => {
    if (hasAudio && !window.confirm('¿Empezar un proyecto nuevo? Se borrará el actual de este dispositivo.')) return;
    engine.stop(false);
    engine.forget();
    await clearAll();
    dispatch({ type: 'load', segments: [] });
    setName('Mi proyecto');
  };

  // ---------- Atajos de teclado (PC) ----------
  const handlers = useRef({ togglePlay, doCut, doCopy, doPaste, doDelete, doSplit, doDuplicate });
  handlers.current = { togglePlay, doCut, doCopy, doPaste, doDelete, doSplit, doDuplicate };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea') || busyRef.current) return;
      const mod = e.ctrlKey || e.metaKey;
      const h = handlers.current;
      const k = e.key.toLowerCase();
      if (e.code === 'Space') { e.preventDefault(); h.togglePlay(); }
      else if (mod && k === 'z' && !e.shiftKey) { e.preventDefault(); dispatch({ type: 'undo' }); }
      else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); dispatch({ type: 'redo' }); }
      else if (mod && k === 'x') { e.preventDefault(); h.doCut(); }
      else if (mod && k === 'c') { e.preventDefault(); h.doCopy(); }
      else if (mod && k === 'v') { e.preventDefault(); h.doPaste(); }
      else if (mod && k === 'd') { e.preventDefault(); h.doDuplicate(); }
      else if (mod && k === 'a') { e.preventDefault(); dispatch({ type: 'select', sel: [0, totalLength(stRef.current.segments)] }); }
      else if (k === 'delete' || k === 'backspace') { e.preventDefault(); h.doDelete(); }
      else if (k === 's' && !mod) { h.doSplit(); }
      else if (k === 'home') { dispatch({ type: 'cursor', pos: 0 }); setViewStart(0); }
      else if (k === 'escape') { dispatch({ type: 'select', sel: null }); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const stRef = useRef(st);
  stRef.current = st;

  // ---------- UI ----------
  const Btn = (p: { label: string; icon: string; onClick: () => void; disabled?: boolean; hint?: string }) => (
    <button className="tool" onClick={p.onClick} disabled={p.disabled} title={p.hint ?? p.label}>
      <span className="ico" aria-hidden>{p.icon}</span>
      <span>{p.label}</span>
    </button>
  );

  const viewEnd = Math.max(0, total - width * spp);

  return (
    <div
      className="app"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        importFiles(e.dataTransfer.files, hasAudio ? 'append' : 'replace');
      }}
    >
      <header>
        <div className="brand">〰 Onda</div>
        <input className="pname" value={name} onChange={(e) => setName(e.target.value)} aria-label="Nombre del proyecto" />
        <div className="hdr-actions">
          <button onClick={() => fileIn.current?.click()}>Abrir</button>
          <button onClick={() => appendIn.current?.click()} disabled={!hasAudio}>+ Unir</button>
          <button onClick={doNew}>Nuevo</button>
        </div>
        <input ref={fileIn} type="file" accept="audio/*,video/*" hidden multiple onChange={(e) => { importFiles(e.target.files, 'replace'); e.target.value = ''; }} />
        <input ref={appendIn} type="file" accept="audio/*,video/*" hidden multiple onChange={(e) => { importFiles(e.target.files, 'append'); e.target.value = ''; }} />
      </header>

      {!hasAudio ? (
        <div className="empty" onClick={() => fileIn.current?.click()}>
          <div className="big">〰</div>
          <p><b>Toca para importar audio o video</b></p>
          <p className="muted">MP3, WAV, M4A, AAC, MP4, MOV… En PC también puedes arrastrar archivos aquí.</p>
        </div>
      ) : (
        <>
          <Waveform
            segments={st.segments}
            viewStart={viewStart}
            samplesPerPx={spp}
            cursor={st.cursor}
            sel={sel}
            playing={playing}
            onCursor={(pos) => dispatch({ type: 'cursor', pos })}
            onSelect={(s) => dispatch({ type: 'select', sel: s })}
            onWidth={setWidth}
            onScroll={(d) => setViewStart((v) => clampView(v + d))}
            onZoom={zoom}
          />
          <input
            className="scroll"
            type="range"
            min={0}
            max={Math.max(1, viewEnd)}
            value={Math.min(viewStart, viewEnd)}
            onChange={(e) => setViewStart(Number(e.target.value))}
            disabled={viewEnd <= 0}
            aria-label="Desplazar"
          />
          <div className="info">
            <span>Cursor <b>{fmt(st.cursor, sr)}</b></span>
            {sel && <span>Selección <b>{fmt(sel[1] - sel[0], sr)}</b></span>}
            <span>Total <b>{fmt(total, sr)}</b></span>
            <span className="zoom">
              <button onClick={() => zoom(1 / 2)} aria-label="Acercar">＋</button>
              <button onClick={() => zoom(2)} aria-label="Alejar">－</button>
              <button onClick={() => fitAll()}>Ver todo</button>
            </span>
          </div>

          <div className="transport">
            <button className="play" onClick={togglePlay}>{playing ? '❚❚ Pausa' : sel ? '▶ Selección' : '▶ Reproducir'}</button>
            <button onClick={() => { dispatch({ type: 'cursor', pos: 0 }); setViewStart(0); }}>⏮ Inicio</button>
            <button onClick={() => dispatch({ type: 'select', sel: [0, total] })}>Todo</button>
            <button onClick={() => dispatch({ type: 'select', sel: null })} disabled={!sel}>Quitar selección</button>
          </div>

          <section>
            <h3>Editar</h3>
            <div className="grid">
              <Btn icon="✂" label="Cortar" onClick={doCut} disabled={!sel} hint="Ctrl+X" />
              <Btn icon="⧉" label="Copiar" onClick={doCopy} disabled={!sel} hint="Ctrl+C" />
              <Btn icon="📋" label="Pegar" onClick={doPaste} disabled={!st.clipboard} hint="Ctrl+V" />
              <Btn icon="🗑" label="Eliminar" onClick={doDelete} disabled={!sel} hint="Supr" />
              <Btn icon="⇤⇥" label="Recortar" onClick={doTrim} disabled={!sel} hint="Deja solo la selección" />
              <Btn icon="⟂" label="Dividir" onClick={doSplit} hint="S — divide en el cursor" />
              <Btn icon="⧺" label="Duplicar" onClick={doDuplicate} disabled={!sel} hint="Ctrl+D" />
              <Btn icon="↶" label="Deshacer" onClick={() => dispatch({ type: 'undo' })} disabled={!st.past.length} hint="Ctrl+Z" />
              <Btn icon="↷" label="Rehacer" onClick={() => dispatch({ type: 'redo' })} disabled={!st.future.length} hint="Ctrl+Y" />
            </div>
          </section>

          <section>
            <h3>Procesar {sel ? 'selección' : 'todo'}</h3>
            <div className="grid">
              <Btn icon="◢" label="Fade in" onClick={() => applyFx('Fade in', { name: 'fadeIn' })} />
              <Btn icon="◣" label="Fade out" onClick={() => applyFx('Fade out', { name: 'fadeOut' })} />
              <Btn icon="▲" label="Normalizar" onClick={() => applyFx('Normalizar', { name: 'normalize', db: -1 })} />
              <Btn icon="+" label="+3 dB" onClick={() => applyFx('+3 dB', { name: 'gain', db: 3 })} />
              <Btn icon="−" label="−3 dB" onClick={() => applyFx('−3 dB', { name: 'gain', db: -3 })} />
              <Btn icon="∅" label="Silenciar" onClick={() => applyFx('Silenciar', { name: 'silence' })} />
              <Btn icon="⇆" label="Invertir" onClick={() => applyFx('Invertir', { name: 'reverse' })} />
            </div>
          </section>

          <section>
            <h3>Exportar</h3>
            <label className="check">
              <input type="checkbox" checked={exportSel} onChange={(e) => setExportSel(e.target.checked)} disabled={!sel} />
              Solo la selección
            </label>
            <div className="grid two">
              <button className="tool primary" onClick={() => doExport('wav')}>WAV (máxima calidad)</button>
              <button className="tool primary" onClick={() => doExport('mp3')}>MP3 192 kbps</button>
            </div>
          </section>
        </>
      )}

      <footer className="muted">
        {st.lastAction ? `Última acción: ${st.lastAction}` : 'Todo se guarda en este dispositivo.'}
      </footer>

      {muteTip && (
        <div className="backdrop" onClick={() => setMuteTip(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Aviso de sonido">
            <h4>¿No se escucha?</h4>
            <p className="muted">
              En el iPhone, el interruptor de silencio (al costado) puede apagar el sonido de Onda. Si no suena, revísalo y
              sube el volumen.
            </p>
            <button className="tool primary" onClick={() => setMuteTip(false)}>Entendido</button>
          </div>
        </div>
      )}
      {ready && (
        <div className="backdrop" onClick={() => setReady(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Archivo listo">
            <h4>Listo: {ready.name}</h4>
            <p className="muted">{(ready.size / 1024 / 1024).toFixed(1)} MB. Toca para guardarlo en Archivos o enviarlo.</p>
            <button className="tool primary" onClick={shareReady}>Guardar / Compartir</button>
            <button onClick={() => downloadFile(ready)}>Descargar</button>
            <button onClick={() => setReady(null)}>Cerrar</button>
          </div>
        </div>
      )}
      {busy && (
        <div className="backdrop center" aria-busy>
          <div className="busy" role="status">
            <span>
              {busy.label}
              {busy.progress != null && ` ${Math.round(busy.progress * 100)}%`}
            </span>
            {busy.progress != null && <progress value={busy.progress} max={1} />}
            {busy.cancel && <button onClick={busy.cancel}>Cancelar</button>}
          </div>
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

