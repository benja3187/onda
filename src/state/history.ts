import { Project, emptyProject, projectSourceIds } from '../project/model';
import { Clipboard } from '../project/ops';

/**
 * Estado del editor + deshacer/rehacer. Como la edición es no destructiva y el
 * proyecto es inmutable, cada paso del historial es solo una referencia al
 * proyecto anterior (no copia audio). Lo que sí ocupa memoria son los sources
 * que esos pasos mantienen vivos: ver `historyOverBudget`.
 */

/** Selección de tiempo [a, b) en una pista. */
export interface RangeSel {
  trackId: string;
  range: [number, number];
}

interface Step {
  project: Project;
  label: string;
}

export interface EditorState {
  project: Project;
  past: Step[];
  future: Step[];
  /** Proyecto antes de un cambio en curso (arrastrar un clip, mover un fader). */
  previewBase: Project | null;
  /** Posición del cursor (muestras). */
  cursor: number;
  sel: RangeSel | null;
  selectedTrack: string | null;
  selectedClip: string | null;
  clipboard: Clipboard | null;
  lastAction: string | null;
}

const LIMIT = 200;

export const initialState = (sampleRate = 48000): EditorState => ({
  project: emptyProject('Mi proyecto', sampleRate),
  past: [],
  future: [],
  previewBase: null,
  cursor: 0,
  sel: null,
  selectedTrack: null,
  selectedClip: null,
  clipboard: null,
  lastAction: null,
});

export type Action =
  | {
      type: 'edit';
      label: string;
      project: Project;
      cursor?: number;
      sel?: RangeSel | null;
      selectedClip?: string | null;
      selectedTrack?: string | null;
    }
  /** Cambio continuo que todavía no entra al historial. */
  | { type: 'preview'; project: Project }
  /** Cierra el cambio continuo: entra al historial con `label` (si cambió algo). */
  | { type: 'commit'; label: string }
  | { type: 'load'; project: Project }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'cursor'; pos: number }
  | { type: 'select'; sel: RangeSel | null }
  | { type: 'selectTrack'; id: string | null }
  | { type: 'selectClip'; id: string | null }
  | { type: 'clipboard'; cb: Clipboard }
  | { type: 'rename'; name: string }
  | { type: 'dropPast'; n: number };

const push = (past: Step[], step: Step) => [...past, step].slice(-LIMIT);

/** Si la pista o el clip seleccionados ya no existen, se deseleccionan. */
function fixSelection(s: EditorState): EditorState {
  const tracks = new Set(s.project.tracks.map((t) => t.id));
  const clips = new Set(s.project.tracks.flatMap((t) => t.clips.map((c) => c.id)));
  const selectedTrack =
    s.selectedTrack && tracks.has(s.selectedTrack) ? s.selectedTrack : (s.project.tracks[0]?.id ?? null);
  const selectedClip = s.selectedClip && clips.has(s.selectedClip) ? s.selectedClip : null;
  const sel = s.sel && tracks.has(s.sel.trackId) ? s.sel : null;
  if (selectedTrack === s.selectedTrack && selectedClip === s.selectedClip && sel === s.sel) return s;
  return { ...s, selectedTrack, selectedClip, sel };
}

export function reducer(state: EditorState, a: Action): EditorState {
  switch (a.type) {
    case 'edit': {
      const base = state.previewBase ?? state.project;
      return fixSelection({
        ...state,
        past: push(state.past, { project: base, label: a.label }),
        future: [],
        previewBase: null,
        project: a.project,
        cursor: a.cursor ?? state.cursor,
        sel: a.sel === undefined ? state.sel : a.sel,
        selectedClip: a.selectedClip === undefined ? state.selectedClip : a.selectedClip,
        selectedTrack: a.selectedTrack === undefined ? state.selectedTrack : a.selectedTrack,
        lastAction: a.label,
      });
    }
    case 'preview':
      return { ...state, previewBase: state.previewBase ?? state.project, project: a.project };
    case 'commit': {
      const base = state.previewBase;
      if (!base) return state;
      if (base === state.project) return { ...state, previewBase: null };
      return fixSelection({
        ...state,
        past: push(state.past, { project: base, label: a.label }),
        future: [],
        previewBase: null,
        lastAction: a.label,
      });
    }
    case 'load':
      return fixSelection({ ...initialState(a.project.sampleRate), project: a.project });
    case 'undo': {
      const prev = state.past[state.past.length - 1];
      if (!prev) return state;
      return fixSelection({
        ...state,
        past: state.past.slice(0, -1),
        future: [{ project: state.project, label: prev.label }, ...state.future],
        previewBase: null,
        project: prev.project,
        sel: null,
        lastAction: `Deshacer: ${prev.label}`,
      });
    }
    case 'redo': {
      const next = state.future[0];
      if (!next) return state;
      return fixSelection({
        ...state,
        past: push(state.past, { project: state.project, label: next.label }),
        future: state.future.slice(1),
        previewBase: null,
        project: next.project,
        sel: null,
        lastAction: `Rehacer: ${next.label}`,
      });
    }
    case 'cursor':
      return { ...state, cursor: Math.max(0, a.pos) };
    case 'select':
      return { ...state, sel: a.sel, selectedTrack: a.sel?.trackId ?? state.selectedTrack };
    case 'selectTrack':
      return { ...state, selectedTrack: a.id };
    case 'selectClip': {
      const track = a.id ? state.project.tracks.find((t) => t.clips.some((c) => c.id === a.id)) : null;
      return { ...state, selectedClip: a.id, selectedTrack: track?.id ?? state.selectedTrack };
    }
    case 'clipboard':
      return { ...state, clipboard: a.cb };
    case 'rename':
      return { ...state, project: { ...state.project, name: a.name } };
    case 'dropPast':
      return { ...state, past: state.past.slice(a.n) };
  }
}

/** Sources que mantiene vivos el estado: proyecto, historial, cambio en curso y portapapeles. */
export function liveSourceIds(s: EditorState): Set<string> {
  const ids = projectSourceIds(s.project);
  const add = (p: Project | null) => p && projectSourceIds(p).forEach((id) => ids.add(id));
  s.past.forEach((h) => add(h.project));
  s.future.forEach((h) => add(h.project));
  add(s.previewBase);
  s.clipboard?.clips.forEach((c) => ids.add(c.sourceId));
  return ids;
}

/**
 * Cuántos pasos de deshacer (los más antiguos) hay que descartar para que el
 * audio que mantiene vivo el estado no pase de `budget` bytes. Nunca descarta
 * lo que usa el proyecto actual; si eso solo ya pasa el límite, devuelve lo
 * necesario para quedarse con lo mínimo.
 */
export function historyOverBudget(s: EditorState, sizeOf: (sourceId: string) => number, budget: number): number {
  const bytes = (st: EditorState) => {
    let total = 0;
    for (const id of liveSourceIds(st)) total += sizeOf(id);
    return total;
  };
  let n = 0;
  while (n < s.past.length && bytes({ ...s, past: s.past.slice(n) }) > budget) n++;
  return n;
}

/** Videos que mantiene vivos el estado (proyecto e historial), para no borrarlos del dispositivo. */
export function liveVideoIds(s: EditorState): Set<string> {
  const ids = new Set<string>();
  for (const p of [s.project, s.previewBase, ...s.past.map((h) => h.project), ...s.future.map((h) => h.project)]) {
    if (p?.video) ids.add(p.video.id);
  }
  return ids;
}
