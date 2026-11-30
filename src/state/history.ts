import { Segment } from '../audio/timeline';

/**
 * Historial para deshacer/rehacer. Como la edición es no destructiva, basta con
 * guardar la lista de segmentos (pesa casi nada) en cada paso.
 */
export interface EditorState {
  segments: Segment[];
  past: { segments: Segment[]; label: string }[];
  future: { segments: Segment[]; label: string }[];
  /** Posición del cursor (muestras). */
  cursor: number;
  /** Selección [inicio, fin) en muestras, o null. */
  sel: [number, number] | null;
  clipboard: Segment[] | null;
  lastAction: string | null;
}

const LIMIT = 200;

export const initialState: EditorState = {
  segments: [],
  past: [],
  future: [],
  cursor: 0,
  sel: null,
  clipboard: null,
  lastAction: null,
};

export type Action =
  | { type: 'edit'; label: string; segments: Segment[]; cursor?: number; sel?: [number, number] | null }
  | { type: 'load'; segments: Segment[] }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'cursor'; pos: number }
  | { type: 'select'; sel: [number, number] | null }
  | { type: 'clipboard'; segs: Segment[] };

export function reducer(state: EditorState, a: Action): EditorState {
  switch (a.type) {
    case 'edit':
      return {
        ...state,
        past: [...state.past, { segments: state.segments, label: a.label }].slice(-LIMIT),
        future: [],
        segments: a.segments,
        cursor: a.cursor ?? state.cursor,
        sel: a.sel === undefined ? state.sel : a.sel,
        lastAction: a.label,
      };
    case 'load':
      return { ...initialState, segments: a.segments };
    case 'undo': {
      const prev = state.past[state.past.length - 1];
      if (!prev) return state;
      return {
        ...state,
        past: state.past.slice(0, -1),
        future: [{ segments: state.segments, label: prev.label }, ...state.future],
        segments: prev.segments,
        sel: null,
        lastAction: `Deshacer: ${prev.label}`,
      };
    }
    case 'redo': {
      const next = state.future[0];
      if (!next) return state;
      return {
        ...state,
        past: [...state.past, { segments: state.segments, label: next.label }],
        future: state.future.slice(1),
        segments: next.segments,
        sel: null,
        lastAction: `Rehacer: ${next.label}`,
      };
    }
    case 'cursor':
      return { ...state, cursor: Math.max(0, a.pos) };
    case 'select':
      return { ...state, sel: a.sel };
    case 'clipboard':
      return { ...state, clipboard: a.segs };
  }
}
