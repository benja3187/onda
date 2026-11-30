/**
 * Modelo de proyecto v2 (multipista). Todo es inmutable: editar = crear un
 * proyecto nuevo (así deshacer/rehacer solo guarda referencias, no audio).
 * Todas las posiciones y largos están en MUESTRAS a `sampleRate`.
 */
import { Segment, newId } from '../audio/timeline';
import type { AutoLane } from './automation';

export type FadeCurve = 'linear' | 'equalPower';

export interface Clip {
  id: string;
  sourceId: string;
  /** Rango usado del source: [srcStart, srcEnd). */
  srcStart: number;
  srcEnd: number;
  /** Dónde empieza el clip en la línea de tiempo. */
  position: number;
  /** Ganancia del clip en dB. */
  gain: number;
  /** Largo de los fades en muestras. */
  fadeIn: number;
  fadeOut: number;
  fadeCurve: FadeCurve;
}

export interface Effect {
  id: string;
  type: string;
  params: Record<string, number>;
  bypass: boolean;
}

export type TrackKind = 'audio' | 'sfx' | 'stem';

export interface Track {
  id: string;
  name: string;
  kind: TrackKind;
  /** Volumen en dB. */
  gain: number;
  /** Paneo de -1 (izquierda) a 1 (derecha). */
  pan: number;
  mute: boolean;
  solo: boolean;
  effects: Effect[];
  /** Ordenados por posición. Pueden superponerse: se suman. */
  clips: Clip[];
  /** Curvas de automatización (volumen, paneo, parámetros de efectos). Opcional: proyectos del Bloque A no la tienen. */
  automation?: AutoLane[];
  /** Grupo (p. ej. los stems de una misma canción): se muestran juntos con el mismo color. */
  group?: string;
}

export interface Marker {
  id: string;
  name: string;
  position: number;
}

export interface VideoRef {
  id: string;
  name: string;
  /** Duración en muestras. */
  length: number;
}

export interface Master {
  gain: number;
  limiter: boolean;
}

export interface Project {
  version: 2;
  name: string;
  sampleRate: number;
  tracks: Track[];
  markers: Marker[];
  master: Master;
  video?: VideoRef;
  /** Grilla de beats para el imán (de "Detectar tempo" o del automix). */
  grid?: { bpm: number; offset: number };
  /** Duración objetivo (muestras), p. ej. un Reel de 30 s: la línea de tiempo y la exportación la usan. */
  targetLength?: number;
  /** Red para la que se prepara (preset de exportación por defecto). */
  social?: SocialPreset;
}

export type SocialPreset = 'none' | 'tiktok' | 'reels' | 'shorts' | 'youtube';

/* ---------- Constructores ---------- */

export const clipLength = (c: Clip) => c.srcEnd - c.srcStart;
export const clipEnd = (c: Clip) => c.position + clipLength(c);

export function newClip(sourceId: string, srcStart: number, srcEnd: number, position: number): Clip {
  return { id: newId('clip'), sourceId, srcStart, srcEnd, position, gain: 0, fadeIn: 0, fadeOut: 0, fadeCurve: 'equalPower' };
}

export function newTrack(name: string, clips: Clip[] = [], kind: TrackKind = 'audio'): Track {
  return { id: newId('trk'), name, kind, gain: 0, pan: 0, mute: false, solo: false, effects: [], clips: sortClips(clips) };
}

export function emptyProject(name: string, sampleRate: number): Project {
  return { version: 2, name, sampleRate, tracks: [], markers: [], master: { gain: 0, limiter: true } };
}

export const sortClips = (clips: Clip[]) => [...clips].sort((a, b) => a.position - b.position);

/** Largo de la pista (fin del último clip). */
export const trackLength = (t: Track) => t.clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0);

/** Largo del proyecto (fin del último clip de cualquier pista, o del video). */
export const projectLength = (p: Project) =>
  Math.max(p.video?.length ?? 0, p.targetLength ?? 0, ...p.tracks.map(trackLength), 0);

/** Un clip visto como segmento (para render y picos). */
export const clipSegment = (c: Clip): Segment => ({ id: c.id, sourceId: c.sourceId, start: c.srcStart, end: c.srcEnd });

/** Sources usados por el proyecto. */
export function projectSourceIds(p: Project): Set<string> {
  const ids = new Set<string>();
  for (const t of p.tracks) for (const c of t.clips) ids.add(c.sourceId);
  return ids;
}

/** Pistas que suenan: sin mute y, si alguna tiene solo, solo esas. */
export function audibleTracks(p: Project): Track[] {
  const anySolo = p.tracks.some((t) => t.solo);
  return p.tracks.filter((t) => !t.mute && (!anySolo || t.solo));
}

/** Color estable para un grupo de pistas. */
export function groupColor(group: string): string {
  let h = 0;
  for (const ch of group) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360} 70% 62%)`;
}

export const dbToGain = (db: number) => (db <= -60 ? 0 : Math.pow(10, db / 20));

/* ---------- Migración ---------- */

/** Proyecto guardado por la fase 1. */
export interface ProjectV1 {
  version: 1;
  name: string;
  segments: Segment[];
  sampleRate: number;
}

/** v1 → v2: una pista con los segmentos como clips consecutivos. */
export function migrateV1(doc: ProjectV1): Project {
  let pos = 0;
  const clips: Clip[] = [];
  for (const s of doc.segments) {
    const len = s.end - s.start;
    if (len <= 0) continue;
    clips.push({ ...newClip(s.sourceId, s.start, s.end, pos), id: s.id });
    pos += len;
  }
  const p = emptyProject(doc.name, doc.sampleRate);
  return { ...p, tracks: clips.length ? [{ ...newTrack('Pista 1', clips) }] : [] };
}

/** Acepta cualquier versión guardada y devuelve un Project v2. */
export function migrate(doc: ProjectV1 | Project): Project {
  if (doc.version === 1) return migrateV1(doc);
  return doc;
}
