import { useEffect, useReducer, useRef, useState } from 'react';
import { Timeline } from './components/Timeline';
import { Mixer } from './components/Mixer';
import { ClipSheet } from './components/ClipSheet';
import { EffectsPanel } from './components/EffectsPanel';
import { SfxPanel } from './components/SfxPanel';
import { MarkersPanel } from './components/MarkersPanel';
import { StationPanel } from './components/StationPanel';
import { AutomixPanel } from './components/AutomixPanel';
import { Guide } from './components/Guide';
import { AsistentePanel } from './components/AsistentePanel';
import { Proceso, aplicarAcciones, contextoProyecto } from './asistente/acciones';
import { duckingPoints, DUCK_DEFAULT } from './redes/dsp';
import { RedesPanel } from './components/RedesPanel';
import { SOCIAL, TEMPLATES, socialRange } from './redes/presets';
import { longSilences } from './redes/dsp';
import { VideoView } from './components/VideoView';
import { readBackup, writeBackup } from './project/backup';
import { newId } from './audio/timeline';
import { AutoView } from './components/Timeline';
import { timeStretch } from './audio/stretch';
import { AutoTarget, automatableTargets, editLane, laneFor, targetInfo, targetKey } from './project/automation';
import { engine, decodeFile, resampleChannels } from './audio/engine';
import { Source, addSource, getSource, pruneSources, sourceBytes } from './audio/sources';
import * as fx from './audio/process';
import { CancelledError, encodeInWorker, fxInWorker, measureInWorker, socialInWorker } from './audio/jobs';
import { decodeErrorMessage } from './audio/formats';
import { renderMix, structureKey, tailSamples } from './audio/graph';
import { Project, SocialPreset, Track, emptyProject, groupColor, newClip, newTrack, projectLength, trackLength } from './project/model';
import {
  compactTrack,
  duplicateClip,
  findClip,
  insertClips,
  removeClip,
  removeRange,
  replaceRange,
  sliceTrack,
  splitClip,
  splitTrackAt,
  trimToRange,
  updateClip,
  updateTrack,
  addMarker,
  nextMarker,
  prevMarker,
} from './project/ops';
import { renderTrackRange, trimmedLength } from './project/render';
import { RangeSel, historyOverBudget, initialState, liveSourceIds, liveVideoIds, reducer } from './state/history';
import {
  clearAll,
  loadProject,
  loadVideo,
  replaceWithBackup,
  requestPersistence,
  saveErrorMessage,
  saveProject,
  saveVideo,
} from './state/persist';

/** iPhone/iPad (los iPad nuevos se presentan como Mac con pantalla táctil). */
const isIOS =
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** Audio que puede retener el historial de deshacer (ver history.historyOverBudget). */
const HISTORY_BUDGET = (isIOS ? 400 : 1500) * 1024 * 1024;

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

const baseName = (f: string) => f.replace(/\.[^.]+$/, '');

/** Duración (s) de un video, leyendo solo sus metadatos. */
function videoDuration(f: File): Promise<number> {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    const url = URL.createObjectURL(f);
    const done = (d: number) => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(d) ? d : 0);
    };
    v.preload = 'metadata';
    v.onloadedmetadata = () => done(v.duration);
    v.onerror = () => done(0);
    v.src = url;
  });
}

/** Lee un archivo por partes (Safari no deja iterar `file.stream()` con for await). */
async function* fileChunks(f: File): AsyncGenerator<Uint8Array> {
  if (!f.stream) {
    yield new Uint8Array(await f.arrayBuffer());
    return;
  }
  const r = f.stream().getReader();
  for (;;) {
    const { value, done } = await r.read();
    if (done) return;
    yield value;
  }
}

/** Solo cambió la mezcla (volumen, paneo, mute/solo, maestro), no los clips: se puede aplicar en vivo. */
const sameClips = (a: Project, b: Project) =>
  a.tracks.length === b.tracks.length && a.tracks.every((t, i) => t.id === b.tracks[i].id && t.clips === b.tracks[i].clips);

/** Alturas de pista: más alta = onda más grande. */
const ALTURAS = [
  { h: 68, nombre: 'Normal' },
  { h: 120, nombre: 'Grande' },
  { h: 200, nombre: 'Enorme' },
];
const readNum = (key: string, def: number, allowed: number[]) => {
  try {
    const v = Number(localStorage.getItem(key));
    return allowed.includes(v) ? v : def;
  } catch {
    return def;
  }
};
const saveNum = (key: string, v: number) => {
  try {
    localStorage.setItem(key, String(v));
  } catch {
    /* sin almacenamiento: solo esta sesión */
  }
};

export default function App() {
  const [st, dispatch] = useReducer(reducer, undefined, () => initialState(engine.sampleRate));
  const [viewStart, setViewStart] = useState(0);
  const [spp, setSpp] = useState(1000); // muestras por píxel
  const [width, setWidth] = useState(300);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState<Busy | null>(null);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const [toast, setToast] = useState<string | null>(null);
  const [exportSel, setExportSel] = useState(false);
  const [snapOn, setSnapOn] = useState(true);
  // Tamaño de la onda (se recuerda en este dispositivo)
  const [laneH, setLaneH] = useState(() => readNum('onda.altura', 120, ALTURAS.map((a) => a.h)));
  const [waveZoom, setWaveZoom] = useState(() => readNum('onda.ampliar', 1, [1, 2, 4]));
  // Pestaña de stem: id de la pista que se ve sola (grande); null = todas
  const [stemTab, setStemTab] = useState<string | null>(null);
  const [stationOpen, setStationOpen] = useState(false);
  const [automixOpen, setAutomixOpen] = useState(false);
  const [iaOpen, setIaOpen] = useState(false);
  const [redesOpen, setRedesOpen] = useState(false);
  const [newSheet, setNewSheet] = useState(false);
  const [help, setHelp] = useState(false);
  // Tutorial breve la primera vez
  const [tutorial, setTutorial] = useState(() => {
    try {
      return !localStorage.getItem('onda.tutorial');
    } catch {
      return false;
    }
  });
  const closeTutorial = () => {
    setTutorial(false);
    try {
      localStorage.setItem('onda.tutorial', '1');
    } catch {
      /* sin almacenamiento */
    }
  };
  /** Automatización que se edita en la línea de tiempo (pista + parámetro), o null. */
  const [autoView, setAutoView] = useState<AutoView | null>(null);
  /** Archivo exportado esperando que el usuario toque "Guardar / Compartir" (iPhone). */
  const [ready, setReady] = useState<File | null>(null);
  const fileIn = useRef<HTMLInputElement>(null);
  const addIn = useRef<HTMLInputElement>(null);
  const videoIn = useRef<HTMLInputElement>(null);
  const backupIn = useRef<HTMLInputElement>(null);
  const loaded = useRef(false);

  const project = st.project;
  const sr = project.sampleRate;
  const total = projectLength(project);
  const hasAudio = total > 0;
  const track = project.tracks.find((t) => t.id === st.selectedTrack) ?? null;
  // Stems (pistas agrupadas) y la pestaña abierta, si su pista sigue existiendo
  const stemTracks = project.tracks.filter((t) => t.group);
  const tabTrack = stemTab ? (stemTracks.find((t) => t.id === stemTab) ?? null) : null;
  const sel: RangeSel | null = st.sel && st.sel.range[1] - st.sel.range[0] > 0 ? st.sel : null;
  const selOnTrack = sel && track && sel.trackId === track.id ? sel.range : null;
  const clipSel = st.selectedClip ? findClip(project, st.selectedClip) : null;
  const autoTrack = autoView ? (project.tracks.find((t) => t.id === autoView.trackId) ?? null) : null;
  // Si la pista o el efecto automatizado desaparecen (deshacer, borrar), cerrar o volver al volumen
  const auto: AutoView | null =
    autoView && autoTrack
      ? targetInfo(autoTrack, autoView.target)
        ? autoView
        : { trackId: autoTrack.id, target: { kind: 'volume' } }
      : null;
  const autoLane = auto && autoTrack ? laneFor(autoTrack, auto.target) : undefined;
  const openAuto = (trackId: string, target: AutoTarget) => {
    setAutoView({ trackId, target });
    dispatch({ type: 'selectTrack', id: trackId });
    dispatch({ type: 'selectClip', id: null });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const say = (msg: string, ms = 2200) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), ms);
  };

  // ---------- Vista ----------
  const fitAll = (len = total) => {
    if (len <= 0) return;
    setViewStart(0);
    setSpp(Math.max(1, (len * 1.02) / width));
  };

  const clampView = (start: number, s = spp) => Math.max(0, Math.min(start, Math.max(0, total - width * s * 0.5)));

  const zoom = (factor: number, anchor = st.cursor) => {
    const maxSpp = Math.max(1, (Math.max(total, sr * 10) / width) * 1.2);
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
        const { project: p, resampledFrom, fromVersion } = res;
        dispatch({ type: 'load', project: p });
        const len = projectLength(p);
        if (len > 0) setSpp(Math.max(1, (len * 1.02) / Math.max(300, window.innerWidth - 100)));
        const k = (r: number) => `${(r / 1000).toLocaleString('es')} kHz`;
        if (resampledFrom) say(`Proyecto convertido de ${k(resampledFrom)} a ${k(engine.sampleRate)}`, 4000);
        else if (fromVersion === 1 && len > 0) say('Proyecto actualizado a multipista', 3000);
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

  // ---------- Autoguardado + límite de memoria del historial ----------
  useEffect(() => {
    if (!loaded.current) return;
    const t = window.setTimeout(() => {
      const drop = historyOverBudget(st, sourceBytes, HISTORY_BUDGET);
      if (drop > 0) {
        dispatch({ type: 'dropPast', n: drop });
        return; // el efecto vuelve a correr con el historial recortado
      }
      // Lo que se conserva: proyecto, deshacer/rehacer, cambio en curso y portapapeles.
      const keep = liveSourceIds(st);
      // Los sources que nadie usa se liberan (su AudioBuffer se va con ellos).
      pruneSources(keep);
      saveProject(st.project, keep, liveVideoIds(st)).catch(async (e) => {
        console.error(e);
        say(await saveErrorMessage(e), 6000);
      });
    }, 800);
    return () => window.clearTimeout(t);
  }, [st]);

  // ---------- Edición ----------
  const need = (cond: unknown, msg: string) => {
    if (!cond) say(msg);
    return !!cond;
  };

  /** Reemplaza una pista (compactando clips contiguos) y registra el paso. */
  const editTrack = (
    t: Track,
    next: Track,
    label: string,
    extra: { cursor?: number; sel?: RangeSel | null; selectedClip?: string | null } = {},
  ) => dispatch({ type: 'edit', label, project: updateTrack(project, t.id, () => compactTrack(next)), ...extra });

  const needSel = () => need(selOnTrack, 'Selecciona una parte de una pista primero');

  const doCopy = () => {
    if (!needSel()) return;
    dispatch({ type: 'clipboard', cb: sliceTrack(track!, selOnTrack![0], selOnTrack![1]) });
    say('Copiado');
  };

  const doCut = () => {
    if (!needSel()) return;
    const [a, b] = selOnTrack!;
    dispatch({ type: 'clipboard', cb: sliceTrack(track!, a, b) });
    editTrack(track!, removeRange(track!, a, b), 'Cortar', { cursor: a, sel: null });
  };

  const doDelete = () => {
    if (!selOnTrack && clipSel) {
      dispatch({ type: 'edit', label: 'Eliminar clip', project: removeClip(project, clipSel.clip.id), selectedClip: null });
      return;
    }
    if (!needSel()) return;
    const [a, b] = selOnTrack!;
    editTrack(track!, removeRange(track!, a, b), 'Eliminar', { cursor: a, sel: null });
  };

  const doPaste = () => {
    const cb = st.clipboard;
    if (!need(cb?.clips.length, 'No hay nada copiado')) return;
    if (!need(track, 'Elige una pista')) return;
    if (selOnTrack) {
      const [a, b] = selOnTrack;
      editTrack(track!, replaceRange(track!, a, b, cb!), 'Pegar (reemplazar)', {
        cursor: a + cb!.length,
        sel: { trackId: track!.id, range: [a, a + cb!.length] },
      });
    } else {
      const at = st.cursor;
      editTrack(track!, insertClips(track!, at, cb!), 'Pegar', {
        cursor: at + cb!.length,
        sel: { trackId: track!.id, range: [at, at + cb!.length] },
      });
    }
  };

  const doTrim = () => {
    if (!need(selOnTrack, 'Selecciona lo que quieres conservar')) return;
    const [a, b] = selOnTrack!;
    editTrack(track!, trimToRange(track!, a, b), 'Recortar', { cursor: 0, sel: null });
  };

  const doSplit = () => {
    if (clipSel) {
      const next = splitClip(project, clipSel.clip.id, st.cursor);
      if (!need(next, 'Pon el cursor dentro del clip para dividirlo')) return;
      dispatch({ type: 'edit', label: 'Dividir clip', project: next!, selectedClip: null });
      return;
    }
    if (!need(track && st.cursor > 0 && st.cursor < trackLength(track), 'Pon el cursor donde quieres dividir')) return;
    dispatch({ type: 'edit', label: 'Dividir', project: updateTrack(project, track!.id, (t) => splitTrackAt(t, st.cursor)) });
  };

  const doDuplicate = () => {
    if (!selOnTrack && clipSel) {
      dispatch({ type: 'edit', label: 'Duplicar clip', project: duplicateClip(project, clipSel.clip.id) });
      return;
    }
    if (!needSel()) return;
    const [a, b] = selOnTrack!;
    const cb = sliceTrack(track!, a, b);
    editTrack(track!, insertClips(track!, b, cb), 'Duplicar', { sel: { trackId: track!.id, range: [b, b + cb.length] }, cursor: b });
  };

  /** Aplica un proceso a la selección (o a toda la pista si no hay selección). */
  const applyFx = async (label: string, spec: fx.FxSpec) => {
    if (!need(track && trackLength(track) > 0, 'Elige una pista con audio')) return;
    const t = track!;
    const [a, b] = selOnTrack ?? [0, trackLength(t)];
    const input = renderTrackRange(t, a, b, (id) => getSource(id)?.channels);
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
    const src = addSource(label, sr, out);
    const len = out[0].length;
    const cb = { clips: [newClip(src.id, 0, len, 0)], length: len };
    editTrack(t, replaceRange(t, a, b, cb), label, { sel: selOnTrack ? { trackId: t.id, range: [a, a + len] } : null });
    say(selOnTrack ? `${label} aplicado a la selección` : `${label} aplicado a la pista`);
  };

  /** Cambia el tempo del clip elegido sin cambiar su tono (crea un audio nuevo). */
  const applyTempo = async (rate: number) => {
    if (!clipSel || rate === 1) return;
    const { clip } = clipSel;
    const src = getSource(clip.sourceId);
    if (!src) return;
    setBusy({ label: 'Cambiando tempo…' });
    try {
      const input = src.channels.map((c) => c.subarray(clip.srcStart, clip.srcEnd));
      const out = await timeStretch(input, sr, rate);
      const ns = addSource(`${src.name} (${Math.round(rate * 100)}%)`, sr, out);
      const len = out[0].length;
      const next = updateClip(project, clip.id, (c) => ({
        ...c,
        sourceId: ns.id,
        srcStart: 0,
        srcEnd: len,
        fadeIn: Math.round(c.fadeIn / rate),
        fadeOut: Math.round(c.fadeOut / rate),
      }));
      dispatch({ type: 'edit', label: `Tempo ${Math.round(rate * 100)} %`, project: next });
      say(`Tempo al ${Math.round(rate * 100)} %: el clip ahora dura ${(len / sr).toFixed(2)} s`);
    } catch (e) {
      console.error(e);
      say('No se pudo cambiar el tempo');
    } finally {
      setBusy(null);
    }
  };

  /** Pone un SFX en el cursor, en la pista SFX (la elegida si es SFX; si no, la primera; si no hay, una nueva). */
  const insertSfx = (src: Source, label: string) => {
    const target =
      (track?.kind === 'sfx' ? track : null) ?? project.tracks.find((t) => t.kind === 'sfx') ?? newTrack('SFX', [], 'sfx');
    const clip = newClip(src.id, 0, src.channels[0].length, st.cursor);
    const exists = project.tracks.some((t) => t.id === target.id);
    const tracks = exists
      ? project.tracks.map((t) => (t.id === target.id ? { ...t, clips: [...t.clips, clip].sort((a, b) => a.position - b.position) } : t))
      : [...project.tracks, { ...target, clips: [clip] }];
    dispatch({ type: 'edit', label, project: { ...project, tracks }, selectedTrack: target.id, selectedClip: clip.id });
    say(`${label.replace(/^Agregar /, '')} en ${fmt(st.cursor, sr)}`);
  };

  const jumpTo = (pos: number | null) => {
    if (pos == null) return;
    dispatch({ type: 'cursor', pos });
    const viewEndNow = viewStart + width * spp;
    if (pos < viewStart || pos > viewEndNow) setViewStart(clampView(pos - width * spp * 0.1));
  };
  const doAddMarker = () => dispatch({ type: 'edit', label: 'Agregar marcador', project: addMarker(project, st.cursor) });

  // ---------- Video de referencia ----------
  const importVideo = async (f: File | undefined) => {
    if (!f) return;
    await engine.unlock().catch(() => {});
    setBusy({ label: 'Importando video…' });
    try {
      let track: Track | null = null;
      let len = 0;
      try {
        const ch = await decodeFile(f);
        const src = addSource(f.name, sr, ch);
        len = src.channels[0].length;
        track = newTrack(`${baseName(f.name)} (audio)`, [newClip(src.id, 0, len, 0)]);
      } catch {
        // Video sin sonido (o con un códec que el navegador no decodifica): solo la imagen
      }
      if (!len) len = Math.round((await videoDuration(f)) * sr);
      if (!len) {
        say('No pude leer ese video. Prueba con MP4 o MOV.', 5000);
        return;
      }
      const ref = { id: newId('vid'), name: f.name, length: len };
      await saveVideo(ref.id, f);
      const base = project.tracks.length ? project : { ...project, name: baseName(f.name) };
      dispatch({
        type: 'edit',
        label: 'Importar video',
        project: { ...base, video: ref, tracks: track ? [...base.tracks, track] : base.tracks },
        selectedTrack: track?.id ?? st.selectedTrack,
      });
      if (!hasAudio) fitAll(len);
      say(track ? 'Video importado con su audio en una pista nueva' : 'Video importado (no tiene audio)', 3500);
    } catch (e) {
      console.error(e);
      say(await saveErrorMessage(e), 6000);
    } finally {
      setBusy(null);
    }
  };

  // ---------- Respaldo .onda.zip ----------
  const exportBackup = async () => {
    setBusy({ label: 'Armando respaldo…', progress: 0 });
    try {
      const parts: Uint8Array[] = [];
      const blob = project.video ? await loadVideo(project.video.id) : undefined;
      await writeBackup(
        project,
        (id) => getSource(id),
        project.video && blob ? { ref: project.video, type: blob.type || 'video/mp4', data: blob } : null,
        (c) => parts.push(c),
        (p) => setBusy((b) => (b ? { ...b, progress: p } : b)),
      );
      const file = new File(parts as BlobPart[], `${project.name || 'onda'}.onda.zip`, { type: 'application/zip' });
      if (isIOS && navigator.canShare?.({ files: [file] })) setReady(file);
      else downloadFile(file);
    } catch (e) {
      console.error(e);
      say('No se pudo armar el respaldo');
    } finally {
      setBusy(null);
    }
  };

  const importBackup = async (f: File | undefined) => {
    if (!f) return;
    if (hasAudio && !window.confirm('¿Abrir el respaldo? Reemplaza el proyecto actual de este dispositivo.')) return;
    engine.stop(false);
    setPlaying(false);
    setBusy({ label: 'Leyendo respaldo…' });
    try {
      const content = await readBackup(fileChunks(f));
      setBusy({ label: 'Guardando…' });
      await replaceWithBackup(
        content.project,
        content.sources,
        content.video ? { id: content.video.ref.id, data: content.video.data } : null,
      );
      const res = await loadProject(engine.sampleRate, resampleChannels);
      if (!res) throw new Error('Respaldo vacío');
      dispatch({ type: 'load', project: res.project });
      const len = projectLength(res.project);
      setViewStart(0);
      setSpp(Math.max(1, (len * 1.02) / width));
      say(`Respaldo "${res.project.name}" abierto`, 3000);
    } catch (e) {
      console.error(e);
      say(e instanceof Error && /Onda|Falta|WAV/.test(e.message) ? e.message : 'No pude leer ese respaldo', 5000);
    } finally {
      setBusy(null);
    }
  };

  /** Pistas que llegan de la Estación (descarga o stems). Al separar, silencia la pista original. */
  const addTracks = (tracks: Track[], label: string, opts: { muteTrackId?: string; name?: string } = {}) => {
    const base = project.tracks.length || !opts.name ? project : { ...project, name: opts.name };
    let list = base.tracks.map((t) => (t.id === opts.muteTrackId ? { ...t, mute: true } : t));
    // Los stems quedan justo debajo de la pista original
    const at = opts.muteTrackId ? list.findIndex((t) => t.id === opts.muteTrackId) + 1 : list.length;
    list = [...list.slice(0, at), ...tracks, ...list.slice(at)];
    const p = { ...base, tracks: list };
    dispatch({ type: 'edit', label, project: p, selectedTrack: tracks[0]?.id, selectedClip: null });
    if (!hasAudio) fitAll(projectLength(p));
  };

  const patchTrack = (id: string, patch: Partial<Track>, label: string) =>
    dispatch({ type: 'edit', label, project: updateTrack(project, id, (t) => ({ ...t, ...patch })) });

  const removeTrack = (id: string) => {
    const t = project.tracks.find((x) => x.id === id);
    if (!t) return;
    if (t.clips.length && !window.confirm(`¿Eliminar la pista "${t.name}"? (Puedes deshacerlo)`)) return;
    dispatch({ type: 'edit', label: 'Eliminar pista', project: { ...project, tracks: project.tracks.filter((x) => x.id !== id) } });
  };

  // ---------- Importar ----------
  /** 'open': proyecto nuevo con los archivos; 'tracks': una pista nueva por archivo, en el cursor. */
  const importFiles = async (fileList: FileList | null, mode: 'open' | 'tracks') => {
    // Copiar antes de cualquier await: el FileList se vacía al resetear el <input>.
    const files = fileList ? Array.from(fileList) : [];
    if (!files.length) return;
    await engine.unlock().catch(() => {});
    setBusy({ label: 'Importando…' });
    try {
      const at = mode === 'open' ? 0 : st.cursor;
      const tracks: Track[] = [];
      // Plantillas: si la pista elegida está vacía, el primer archivo va ahí (conserva su nombre)
      const fillTrack = mode === 'tracks' && track && track.clips.length === 0 ? track : null;
      const errors: string[] = [];
      // Si un archivo falla, se importan los demás y se explica cuál falló y por qué.
      for (const [i, f] of files.entries()) {
        if (files.length > 1) setBusy({ label: `Importando ${i + 1} de ${files.length}…` });
        try {
          const ch = await decodeFile(f);
          const src = addSource(f.name, sr, ch);
          tracks.push(newTrack(baseName(f.name), [newClip(src.id, 0, src.channels[0].length, at)]));
        } catch (e) {
          console.error(e);
          errors.push(decodeErrorMessage(f.name, f.type, isIOS));
        }
      }
      // Ceder el hilo antes de dibujar: así copiar el audio y dibujar la onda no se suman en un solo bloqueo.
      await new Promise((r) => setTimeout(r, 0));
      if (tracks.length) {
        if (mode === 'open') {
          const p: Project = { ...emptyProject(baseName(files[0].name), sr), tracks };
          dispatch({ type: 'edit', label: 'Abrir', project: p, cursor: 0, sel: null, selectedClip: null, selectedTrack: tracks[0].id });
          const len = projectLength(p);
          setViewStart(0);
          setSpp(Math.max(1, (len * 1.02) / width));
        } else if (fillTrack) {
          const [first, ...rest] = tracks;
          const filled = project.tracks.map((t) => (t.id === fillTrack.id ? { ...t, clips: first.clips } : t));
          const p = { ...project, tracks: [...filled, ...rest] };
          dispatch({ type: 'edit', label: `Audio en ${fillTrack.name}`, project: p, selectedTrack: fillTrack.id, sel: null });
          if (!hasAudio) fitAll(projectLength(p));
        } else {
          const p = { ...project, tracks: [...project.tracks, ...tracks] };
          dispatch({ type: 'edit', label: 'Agregar pista', project: p, selectedTrack: tracks[0].id, sel: null });
          if (!hasAudio) fitAll(projectLength(p));
        }
      }
      if (errors.length) say(errors.join('\n'), 6000);
      else if (tracks.length) say(mode === 'open' ? 'Audio importado' : tracks.length > 1 ? 'Pistas agregadas' : 'Pista agregada');
    } finally {
      setBusy(null);
    }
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
    const from = sel ? sel.range[0] : st.cursor >= total ? 0 : st.cursor;
    await engine.play(project, from, sel ? sel.range[1] : undefined);
    setPlaying(engine.playing);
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

  // Mezcla en vivo; si cambian los clips mientras suena, detener
  const lastProject = useRef(project);
  useEffect(() => {
    const prev = lastProject.current;
    lastProject.current = project;
    if (!engine.playing || prev === project) return;
    if (!sameClips(prev, project)) {
      engine.stop(false);
      setPlaying(false);
    } else if (structureKey(prev) !== structureKey(project)) {
      // Efectos agregados/quitados/reordenados o automatización editada: rearmar sin cortar
      engine.restart(project, sel ? sel.range[1] : undefined).catch((e) => console.error(e));
    } else engine.mix(project);
  }, [project, sel]);

  // ---------- Exportar ----------
  const social: SocialPreset = project.social ?? 'none';
  const doExport = async (kind: 'wav' | 'mp3') => {
    if (!need(hasAudio, 'No hay audio para exportar')) return;
    const [a, b] = exportSel && sel ? sel.range : socialRange(project, social, total);
    setBusy({ label: 'Mezclando…' });
    let ch: Float32Array[];
    try {
      // Hasta el final: dejar sonar la cola de reverb/delay (y cortar el silencio que sobre)
      const toEnd = !(exportSel && sel) && b >= total;
      ch = await renderMix(project, a, b, engine.getBuffer, toEnd ? tailSamples(project) : 0);
      const n = toEnd ? trimmedLength(ch, b - a) : b - a;
      if (n < ch[0].length) ch = ch.map((c) => c.slice(0, n));
    } catch (e) {
      console.error(e);
      setBusy(null);
      say('No se pudo mezclar el proyecto');
      return;
    }
    if (social !== 'none') {
      // Para redes: −14 LUFS y pico real ≤ −1 dBTP
      const nj = socialInWorker(ch, sr, SOCIAL[social].lufs, SOCIAL[social].ceiling);
      setBusy({ label: `Ajustando para ${SOCIAL[social].label}…`, cancel: nj.cancel });
      try {
        ch = await nj.promise;
      } catch (e) {
        setBusy(null);
        if (!(e instanceof CancelledError)) say('No se pudo ajustar la sonoridad');
        return;
      }
    }
    const label = kind === 'mp3' ? 'Creando MP3…' : 'Creando WAV…';
    const job = encodeInWorker(kind, ch, sr, (p) => setBusy((bz) => (bz ? { ...bz, progress: p } : bz)));
    setBusy({ label, progress: 0, cancel: job.cancel });
    try {
      const blob = await job.promise;
      const fname = `${project.name || 'onda'}${exportSel && sel ? ' (selección)' : social !== 'none' ? ` (${SOCIAL[social].label})` : ''}.${kind}`;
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

  const doNew = async (template?: (typeof TEMPLATES)[number]) => {
    if (hasAudio && !window.confirm('¿Empezar un proyecto nuevo? Se borrará el actual de este dispositivo.')) return;
    setNewSheet(false);
    engine.stop(false);
    await clearAll();
    const p = template ? template.make(sr) : emptyProject('Mi proyecto', sr);
    dispatch({ type: 'load', project: p });
    if (p.targetLength) {
      setViewStart(0);
      setSpp(Math.max(1, (p.targetLength * 1.02) / width));
      say(`${template!.name}: elige una pista y toca "+ Pista" para poner tu audio en ella`, 5000);
    }
  };

  /** Mide la mezcla completa (en el worker). */
  const doMeasure = async () => {
    if (!need(hasAudio, 'No hay audio para medir')) return null;
    setBusy({ label: 'Midiendo…' });
    try {
      const [a, b] = socialRange(project, social, total);
      const ch = await renderMix(project, a, b, engine.getBuffer);
      return await measureInWorker(ch, sr).promise;
    } catch (e) {
      console.error(e);
      say('No se pudo medir');
      return null;
    } finally {
      setBusy(null);
    }
  };

  /** Quita los silencios largos de la pista elegida (deja aire a cada lado). */
  const doRemoveSilences = () => {
    if (!need(track && trackLength(track) > 0, 'Elige una pista con audio')) return;
    const t = track!;
    const ch = renderTrackRange(t, 0, trackLength(t), (id) => getSource(id)?.channels);
    const gaps = longSilences(ch, sr);
    if (!gaps.length) return say('No hay silencios largos en esta pista');
    let next = t;
    for (const [a, b] of [...gaps].reverse()) next = removeRange(next, a, b);
    const quitado = gaps.reduce((s, [a, b]) => s + b - a, 0) / sr;
    editTrack(t, next, `Quitar silencios (${gaps.length})`, { sel: null });
    say(`Se quitaron ${gaps.length} silencios (${quitado.toFixed(1)} s)`);
  };

  // ---------- Asistente de IA ----------
  /** Procesa una pista entera para el asistente (mismo resultado que los botones de Procesar). */
  const procesarPista = async (p: Project, trackId: string, proceso: Proceso): Promise<Project> => {
    const t = p.tracks.find((x) => x.id === trackId);
    if (!t || !trackLength(t)) return p;
    const len = trackLength(t);
    const ch = renderTrackRange(t, 0, len, (id) => getSource(id)?.channels);
    let nt: Track;
    if (proceso === 'quitar_silencios') {
      nt = t;
      for (const [a, b] of [...longSilences(ch, sr)].reverse()) nt = removeRange(nt, a, b);
    } else {
      const spec: fx.FxSpec =
        proceso === 'normalizar'
          ? { name: 'normalize', db: -1 }
          : proceso === 'quitar_ruido'
            ? { name: 'denoise', amount: 0.85 }
            : proceso === 'invertir'
              ? { name: 'reverse' }
              : { name: 'silence' };
      const job = fxInWorker(ch, sr, spec);
      setBusy({ label: `Asistente: ${proceso.replace('_', ' ')} en ${t.name}…`, cancel: job.cancel });
      try {
        const out = await job.promise;
        const src = addSource(`${t.name} (${proceso.replace('_', ' ')})`, sr, out);
        nt = replaceRange(t, 0, len, { clips: [newClip(src.id, 0, out[0].length, 0)], length: out[0].length });
      } finally {
        setBusy(null);
      }
    }
    return { ...p, tracks: p.tracks.map((x) => (x.id === trackId ? nt : x)) };
  };

  const runAsistente = async (acciones: Parameters<typeof aplicarAcciones>[1]) => {
    const r = await aplicarAcciones(stRef.current.project, acciones, {
      selectedTrackId: stRef.current.selectedTrack,
      ducking: (p, voiceId, depth) => {
        const voice = p.tracks.find((t) => t.id === voiceId)!;
        const ch = renderTrackRange(voice, 0, trackLength(voice), (id) => getSource(id)?.channels);
        const pts = duckingPoints(ch, p.sampleRate, { ...DUCK_DEFAULT, depth });
        if (!pts.length) return null;
        const music = p.tracks.filter((t) => t.id !== voiceId && t.kind !== 'sfx' && t.clips.length);
        let next = p;
        for (const m of music) next = editLane(next, m.id, { kind: 'volume' }, (l) => ({ ...l, points: pts, enabled: true }));
        return next;
      },
      procesar: procesarPista,
    });
    if (r.project !== stRef.current.project) dispatch({ type: 'edit', label: 'Asistente', project: r.project });
    return r;
  };

  // ---------- Atajos de teclado (PC) ----------
  const handlers = useRef({ togglePlay, doCut, doCopy, doPaste, doDelete, doSplit, doDuplicate, doAddMarker, jumpTo });
  handlers.current = { togglePlay, doCut, doCopy, doPaste, doDelete, doSplit, doDuplicate, doAddMarker, jumpTo };
  const stRef = useRef(st);
  stRef.current = st;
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
      else if (mod && k === 'a') {
        e.preventDefault();
        const s = stRef.current;
        const t = s.project.tracks.find((x) => x.id === s.selectedTrack);
        if (t) dispatch({ type: 'select', sel: { trackId: t.id, range: [0, trackLength(t)] } });
      }
      else if (k === 'delete' || k === 'backspace') { e.preventDefault(); h.doDelete(); }
      else if (k === 's' && !mod) { h.doSplit(); }
      else if (k === 'm' && !mod) { h.doAddMarker(); }
      else if (k === ']') { h.jumpTo(nextMarker(stRef.current.project, stRef.current.cursor)); }
      else if (k === '[') { h.jumpTo(prevMarker(stRef.current.project, stRef.current.cursor)); }
      else if (k === 'home') { dispatch({ type: 'cursor', pos: 0 }); setViewStart(0); }
      else if (k === 'escape') { dispatch({ type: 'select', sel: null }); dispatch({ type: 'selectClip', id: null }); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ---------- UI ----------
  const Btn = (p: { label: string; icon: string; onClick: () => void; disabled?: boolean; hint?: string }) => (
    <button className="tool" onClick={p.onClick} disabled={p.disabled} title={p.hint ?? p.label}>
      <span className="ico" aria-hidden>{p.icon}</span>
      <span>{p.label}</span>
    </button>
  );

  const viewEnd = Math.max(0, total - width * spp);
  const canRange = !!selOnTrack;

  return (
    <div
      className={`app${clipSel ? ' with-sheet' : ''}`}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        importFiles(e.dataTransfer.files, hasAudio ? 'tracks' : 'open');
      }}
    >
      <header>
        <div className="brand">〰 Onda</div>
        <input
          className="pname"
          value={project.name}
          onChange={(e) => dispatch({ type: 'rename', name: e.target.value })}
          aria-label="Nombre del proyecto"
        />
        <div className="hdr-actions">
          <button onClick={() => fileIn.current?.click()}>Abrir</button>
          <button onClick={() => addIn.current?.click()} disabled={!hasAudio}>+ Pista</button>
          <button onClick={() => setNewSheet(true)}>Nuevo</button>
          <button onClick={() => setHelp(true)} aria-label="Ayuda y atajos" title="Guía de funciones y modos">?</button>
        </div>
        <input ref={fileIn} type="file" accept="audio/*,video/*" hidden multiple onChange={(e) => { importFiles(e.target.files, 'open'); e.target.value = ''; }} />
        <input ref={videoIn} type="file" accept="video/*" hidden data-testid="video-in" onChange={(e) => { importVideo(e.target.files?.[0]); e.target.value = ''; }} />
        <input ref={backupIn} type="file" accept=".zip,application/zip" hidden data-testid="backup-in" onChange={(e) => { importBackup(e.target.files?.[0]); e.target.value = ''; }} />
        <input ref={addIn} type="file" accept="audio/*,video/*" hidden multiple data-testid="add-track" onChange={(e) => { importFiles(e.target.files, 'tracks'); e.target.value = ''; }} />
      </header>

      {!hasAudio ? (
        <div className="empty" onClick={() => fileIn.current?.click()}>
          <div className="big">〰</div>
          <p><b>Toca para importar audio o video</b></p>
          <p className="muted">MP3, WAV, M4A, AAC, MP4, MOV… En PC también puedes arrastrar archivos aquí.</p>
          <div className="empty-alt" onClick={(e) => e.stopPropagation()}>
            <button onClick={() => videoIn.current?.click()}>🎬 Empezar con un video</button>
            <button onClick={() => backupIn.current?.click()}>📦 Abrir respaldo .onda.zip</button>
          </div>
        </div>
      ) : (
        <>
          {project.video && (
            <VideoView
              video={project.video}
              sampleRate={sr}
              playing={playing}
              cursor={st.cursor}
              onRemove={() => dispatch({ type: 'edit', label: 'Quitar video', project: { ...project, video: undefined } })}
            />
          )}
          {auto && autoTrack && (
            <div className="autobar" role="toolbar" aria-label="Automatización">
              <span className="ab-title">〽 {autoTrack.name}</span>
              <select
                value={targetKey(auto.target)}
                aria-label="Parámetro a automatizar"
                onChange={(e) => {
                  const t = automatableTargets(autoTrack).find((x) => targetKey(x) === e.target.value);
                  if (t) setAutoView({ trackId: autoTrack.id, target: t });
                }}
              >
                {automatableTargets(autoTrack).map((t) => {
                  const has = (laneFor(autoTrack, t)?.points.length ?? 0) > 0;
                  return (
                    <option key={targetKey(t)} value={targetKey(t)}>
                      {has ? '● ' : ''}
                      {targetInfo(autoTrack, t)!.label}
                    </option>
                  );
                })}
              </select>
              <label className="check">
                <input
                  type="checkbox"
                  checked={autoLane?.enabled ?? true}
                  disabled={!autoLane}
                  onChange={() =>
                    dispatch({
                      type: 'edit',
                      label: autoLane?.enabled ? 'Desactivar automatización' : 'Activar automatización',
                      project: editLane(project, autoTrack.id, auto.target, (l) => ({ ...l, enabled: !l.enabled })),
                    })
                  }
                />
                Activa
              </label>
              <button
                disabled={!autoLane?.points.length}
                onClick={() =>
                  dispatch({
                    type: 'edit',
                    label: 'Borrar automatización',
                    project: editLane(project, autoTrack.id, auto.target, (l) => ({ ...l, points: [] })),
                  })
                }
              >
                Borrar curva
              </button>
              <button onClick={() => setAutoView(null)} aria-label="Cerrar automatización">✕</button>
              <p className="muted hint">
                Toca la pista para agregar puntos, arrástralos para moverlos y mantén presionado uno para borrarlo.
              </p>
            </div>
          )}
          {stemTracks.length > 0 && (
            <div className="stem-tabs" role="tablist" aria-label="Stems">
              <button role="tab" aria-selected={!tabTrack} className={!tabTrack ? 'on' : ''} onClick={() => setStemTab(null)}>
                Todas
              </button>
              {stemTracks.map((t) => (
                <button
                  key={t.id}
                  role="tab"
                  aria-selected={tabTrack?.id === t.id}
                  className={tabTrack?.id === t.id ? 'on' : ''}
                  style={{ borderBottomColor: groupColor(t.group!) }}
                  onClick={() => {
                    setStemTab(t.id);
                    dispatch({ type: 'selectTrack', id: t.id });
                  }}
                  title={`${t.group} · ${t.name}`}
                >
                  {t.mute ? '🔇 ' : ''}
                  {t.name}
                </button>
              ))}
            </div>
          )}
          <Timeline
            laneH={tabTrack ? Math.max(laneH, 240) : laneH}
            waveZoom={waveZoom}
            onlyTracks={tabTrack ? [tabTrack.id] : null}
            project={project}
            viewStart={viewStart}
            samplesPerPx={spp}
            cursor={st.cursor}
            sel={sel}
            selectedTrack={st.selectedTrack}
            selectedClip={st.selectedClip}
            playing={playing}
            snapOn={snapOn}
            auto={auto}
            onToggleAuto={(id) => (auto?.trackId === id ? setAutoView(null) : openAuto(id, { kind: 'volume' }))}
            onCursor={(pos, trackId) => {
              dispatch({ type: 'cursor', pos });
              if (trackId) dispatch({ type: 'selectTrack', id: trackId });
            }}
            onSelect={(s) => dispatch({ type: 'select', sel: s })}
            onSelectTrack={(id) => dispatch({ type: 'selectTrack', id })}
            onSelectClip={(id) => dispatch({ type: 'selectClip', id })}
            onPreview={(p) => dispatch({ type: 'preview', project: p })}
            onCommit={(label) => dispatch({ type: 'commit', label })}
            onTrackPatch={patchTrack}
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
            {sel && <span>Selección <b>{fmt(sel.range[1] - sel.range[0], sr)}</b></span>}
            <span>Total <b>{fmt(total, sr)}</b></span>
            <span className="zoom">
              <button className={snapOn ? 'on' : ''} aria-pressed={snapOn} onClick={() => setSnapOn(!snapOn)} title="Imán: pega clips a bordes, cursor y marcadores">🧲</button>
              <button onClick={() => zoom(1 / 2)} aria-label="Acercar">＋</button>
              <button onClick={() => zoom(2)} aria-label="Alejar">－</button>
              <button onClick={() => fitAll()}>Ver todo</button>
              <button
                onClick={() => {
                  const i = ALTURAS.findIndex((a) => a.h === laneH);
                  const n = ALTURAS[(i + 1) % ALTURAS.length].h;
                  setLaneH(n);
                  saveNum('onda.altura', n);
                }}
                aria-label="Altura de las pistas"
                title="Altura de las pistas"
              >
                ↕ {ALTURAS.find((a) => a.h === laneH)?.nombre}
              </button>
              <button
                onClick={() => {
                  const n = waveZoom >= 4 ? 1 : waveZoom * 2;
                  setWaveZoom(n);
                  saveNum('onda.ampliar', n);
                }}
                aria-label="Ampliar la onda"
                title="Ampliar la onda (solo la vista; no cambia el volumen)"
                className={waveZoom > 1 ? 'on' : ''}
              >
                ≋ ×{waveZoom}
              </button>
            </span>
          </div>

          <div className="transport">
            <button className="play" onClick={togglePlay}>{playing ? '❚❚ Pausa' : sel ? '▶ Selección' : '▶ Reproducir'}</button>
            <button onClick={() => { dispatch({ type: 'cursor', pos: 0 }); setViewStart(0); }}>⏮ Inicio</button>
            <button
              onClick={() => track && dispatch({ type: 'select', sel: { trackId: track.id, range: [0, trackLength(track)] } })}
              disabled={!track}
            >
              Toda la pista
            </button>
            <button onClick={() => dispatch({ type: 'select', sel: null })} disabled={!sel}>Quitar selección</button>
            <span className="mk-nav">
              <button onClick={() => jumpTo(prevMarker(project, st.cursor))} aria-label="Marcador anterior" title="Marcador anterior ([)">◀◆</button>
              <button onClick={doAddMarker} aria-label="Agregar marcador" title="Marcador en el cursor (M)">◆</button>
              <button onClick={() => jumpTo(nextMarker(project, st.cursor))} aria-label="Marcador siguiente" title="Marcador siguiente (])">◆▶</button>
            </span>
          </div>

          <section>
            <h3>Editar {track ? `· ${track.name}` : ''}</h3>
            <div className="grid">
              <Btn icon="✂" label="Cortar" onClick={doCut} disabled={!canRange} hint="Ctrl+X" />
              <Btn icon="⧉" label="Copiar" onClick={doCopy} disabled={!canRange} hint="Ctrl+C" />
              <Btn icon="📋" label="Pegar" onClick={doPaste} disabled={!st.clipboard} hint="Ctrl+V — en el cursor de la pista elegida" />
              <Btn icon="🗑" label="Eliminar" onClick={doDelete} disabled={!canRange && !clipSel} hint="Supr" />
              <Btn icon="⇤⇥" label="Recortar" onClick={doTrim} disabled={!canRange} hint="Deja solo la selección" />
              <Btn icon="⟂" label="Dividir" onClick={doSplit} hint="S — divide en el cursor" />
              <Btn icon="⧺" label="Duplicar" onClick={doDuplicate} disabled={!canRange && !clipSel} hint="Ctrl+D" />
              <Btn icon="⋯" label="Quitar silencios" onClick={doRemoveSilences} disabled={!track} hint="Quita silencios de más de 0,7 s de la pista" />
              <Btn icon="↶" label="Deshacer" onClick={() => dispatch({ type: 'undo' })} disabled={!st.past.length} hint="Ctrl+Z" />
              <Btn icon="↷" label="Rehacer" onClick={() => dispatch({ type: 'redo' })} disabled={!st.future.length} hint="Ctrl+Y" />
            </div>
            <p className="muted hint">Mantén presionado un clip para seleccionarlo y moverlo. Con el clip elegido, arrastra sus bordes para recortarlo.</p>
          </section>

          <section>
            <h3>Procesar {selOnTrack ? 'selección' : 'pista'}</h3>
            <div className="grid">
              <Btn icon="◢" label="Fade in" onClick={() => applyFx('Fade in', { name: 'fadeIn' })} />
              <Btn icon="◣" label="Fade out" onClick={() => applyFx('Fade out', { name: 'fadeOut' })} />
              <Btn icon="▲" label="Normalizar" onClick={() => applyFx('Normalizar', { name: 'normalize', db: -1 })} />
              <Btn icon="+" label="+3 dB" onClick={() => applyFx('+3 dB', { name: 'gain', db: 3 })} />
              <Btn icon="−" label="−3 dB" onClick={() => applyFx('−3 dB', { name: 'gain', db: -3 })} />
              <Btn icon="∅" label="Silenciar" onClick={() => applyFx('Silenciar', { name: 'silence' })} />
              <Btn icon="⇆" label="Invertir" onClick={() => applyFx('Invertir', { name: 'reverse' })} />
              <Btn icon="≋" label="Quitar ruido" onClick={() => applyFx('Quitar ruido', { name: 'denoise', amount: 0.85 })} hint="Resta el ruido de fondo (aprende de las partes silenciosas)" />
            </div>
          </section>

          {track && (
            <section>
              <h3>Efectos · {track.name}</h3>
              <EffectsPanel
                project={project}
                track={track}
                onPreview={(p) => dispatch({ type: 'preview', project: p })}
                onCommit={(label) => dispatch({ type: 'commit', label })}
                onEdit={(p, label) => dispatch({ type: 'edit', label, project: p })}
                onAutomate={(effectId, param) => openAuto(track.id, { kind: 'fx', effectId, param })}
              />
            </section>
          )}

          <section>
            <h3>Mezclador</h3>
            <Mixer
              project={project}
              selectedTrack={st.selectedTrack}
              onPreview={(p) => dispatch({ type: 'preview', project: p })}
              onCommit={(label) => dispatch({ type: 'commit', label })}
              onSelectTrack={(id) => dispatch({ type: 'selectTrack', id })}
              onRemoveTrack={removeTrack}
            />
          </section>

          <details className="panel" open>
            <summary>Efectos de sonido (SFX)</summary>
            <SfxPanel
              sampleRate={sr}
              onInsert={insertSfx}
              say={say}
              setBusy={(label) => setBusy(label ? { label } : null)}
            />
          </details>

          <details className="panel">
            <summary>Marcadores ({project.markers.length})</summary>
            <MarkersPanel
              project={project}
              cursor={st.cursor}
              onEdit={(p, label) => dispatch({ type: 'edit', label, project: p })}
              onPreview={(p) => dispatch({ type: 'preview', project: p })}
              onCommit={(label) => dispatch({ type: 'commit', label })}
              onJump={jumpTo}
            />
          </details>

          <section>
            <h3>Exportar mezcla</h3>
            <label className="mx-ctl export-dest">
              <span>Destino</span>
              <select
                value={social}
                aria-label="Destino de la exportación"
                onChange={(e) => dispatch({ type: 'edit', label: 'Destino de exportación', project: { ...project, social: e.target.value as SocialPreset } })}
              >
                {Object.entries(SOCIAL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
              <b />
            </label>
            {social !== 'none' && (
              <p className="muted hint">
                Se ajusta a {SOCIAL[social].lufs} LUFS con pico real ≤ {SOCIAL[social].ceiling} dBTP
                {project.video ? ', recortado a la duración del video' : project.targetLength ? `, ${Math.round(project.targetLength / sr)} s` : ''}.
              </p>
            )}
            <label className="check">
              <input type="checkbox" checked={exportSel} onChange={(e) => setExportSel(e.target.checked)} disabled={!sel} />
              Solo el tiempo seleccionado (todas las pistas)
            </label>
            <div className="grid two">
              <button className="tool primary" onClick={() => doExport('wav')}>WAV (máxima calidad)</button>
              <button className="tool primary" onClick={() => doExport('mp3')}>MP3 192 kbps</button>
            </div>
          </section>
        </>
      )}

      <details className="panel" open={stationOpen} onToggle={(e) => setStationOpen((e.target as HTMLDetailsElement).open)}>
        <summary>Estación PC (descargas y stems)</summary>
        {stationOpen && (
          <StationPanel
            sampleRate={sr}
            cursor={st.cursor}
            clipSel={clipSel}
            onAddTracks={addTracks}
            say={say}
            setBusy={setBusy}
            isIOS={isIOS}
          />
        )}
      </details>

      {hasAudio && (
        <details className="panel" open={redesOpen} onToggle={(e) => setRedesOpen((e.target as HTMLDetailsElement).open)}>
          <summary>Para redes (sonoridad, ducking, grilla)</summary>
          {redesOpen && (
            <RedesPanel
              project={project}
              selectedTrack={track}
              onEdit={(p, label) => dispatch({ type: 'edit', label, project: p })}
              onMeasure={doMeasure}
              say={say}
              setBusy={setBusy}
            />
          )}
        </details>
      )}

      <details className="panel" open={iaOpen} onToggle={(e) => setIaOpen((e.target as HTMLDetailsElement).open)}>
        <summary>✨ Asistente de IA (háblale en español)</summary>
        {iaOpen && (
          <AsistentePanel
            contexto={() => contextoProyecto(stRef.current.project, stRef.current.selectedTrack)}
            onRun={runAsistente}
            isIOS={isIOS}
          />
        )}
      </details>

      <details className="panel" open={automixOpen} onToggle={(e) => setAutomixOpen((e.target as HTMLDetailsElement).open)}>
        <summary>Automix (mezclar canciones)</summary>
        {automixOpen && (
          <AutomixPanel
            project={project}
            onApply={(p, label) => {
              dispatch({ type: 'edit', label, project: p, selectedClip: null, sel: null, cursor: 0 });
              setViewStart(0);
              setSpp(Math.max(1, (projectLength(p) * 1.02) / width));
            }}
            onListen={async (from, to) => {
              dispatch({ type: 'cursor', pos: from });
              setViewStart(clampView(from - width * spp * 0.1));
              await engine.play(st.project, from, to);
              setPlaying(engine.playing);
            }}
            say={say}
            setBusy={setBusy}
          />
        )}
      </details>

      {hasAudio && (
        <section>
          <h3>Proyecto</h3>
          <div className="grid two">
            <button className="tool" onClick={() => videoIn.current?.click()}>
              <span className="ico">🎬</span>
              <span>{project.video ? 'Cambiar video' : 'Video de referencia'}</span>
            </button>
            <button className="tool" onClick={exportBackup}>
              <span className="ico">📦</span>
              <span>Guardar respaldo .onda.zip</span>
            </button>
            <button className="tool" onClick={() => backupIn.current?.click()}>
              <span className="ico">📂</span>
              <span>Abrir respaldo</span>
            </button>
          </div>
          <p className="muted hint">El respaldo lleva todo (audios sin pérdida, efectos, automatización, marcadores y video) para pasarlo entre el iPhone y el PC.</p>
        </section>
      )}

      <footer className="muted">
        {st.lastAction ? `Última acción: ${st.lastAction}` : 'Todo se guarda en este dispositivo.'}
      </footer>

      {clipSel && (
        <ClipSheet
          key={`${clipSel.clip.id}:${clipSel.clip.sourceId}`}
          project={project}
          clip={clipSel.clip}
          onPreview={(p) => dispatch({ type: 'preview', project: p })}
          onCommit={(label) => dispatch({ type: 'commit', label })}
          onSplit={doSplit}
          onTempo={applyTempo}
          onDuplicate={() => dispatch({ type: 'edit', label: 'Duplicar clip', project: duplicateClip(project, clipSel.clip.id) })}
          onRemove={() => dispatch({ type: 'edit', label: 'Eliminar clip', project: removeClip(project, clipSel.clip.id), selectedClip: null })}
          onClose={() => dispatch({ type: 'selectClip', id: null })}
        />
      )}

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
      {newSheet && (
        <div className="backdrop" onClick={() => setNewSheet(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Nuevo proyecto">
            <h4>Nuevo proyecto</h4>
            <button className="tool primary" onClick={() => doNew()}>
              Vacío
            </button>
            {TEMPLATES.map((t) => (
              <button key={t.id} className="tool tpl" onClick={() => doNew(t)}>
                <b>{t.name}</b>
                <span className="muted">{t.description}</span>
              </button>
            ))}
            <button onClick={() => setNewSheet(false)}>Cancelar</button>
          </div>
        </div>
      )}
      {(help || tutorial) && (
        <div className="backdrop" onClick={() => (help ? setHelp(false) : closeTutorial())}>
          <div className="sheet help" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={help ? 'Ayuda' : 'Bienvenida'}>
            <h4>{help ? 'Guía de Onda' : 'Bienvenido a Onda 〰'}</h4>
            {help ? (
              <Guide />
            ) : (
              <>
                <ol className="tips">
                  <li><b>Importa</b> audio o video (o empieza con una plantilla en "Nuevo"). Todo queda en este dispositivo.</li>
                  <li><b>Toca</b> la onda para mover el cursor; <b>arrastra</b> para seleccionar; <b>mantén presionado</b> un clip para moverlo o recortarlo.</li>
                  <li><b>↕</b> agranda las pistas y <b>≋</b> amplía la onda.</li>
                  <li>Usa <b>Efectos</b>, <b>SFX</b> y <b>Para redes</b> (ducking, sonoridad) y escucha con ▶.</li>
                  <li><b>Exporta</b> eligiendo el destino (TikTok, Reels…): queda a −14 LUFS listo para subir.</li>
                </ol>
                <button
                  className="tool"
                  onClick={() => {
                    closeTutorial();
                    setHelp(true);
                  }}
                >
                  Ver la guía completa (funciones y modos)
                </button>
              </>
            )}
            <button className="tool primary" onClick={() => (help ? setHelp(false) : closeTutorial())}>
              {help ? 'Cerrar' : 'Empezar'}
            </button>
          </div>
        </div>
      )}
      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
