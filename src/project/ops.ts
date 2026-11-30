/**
 * Operaciones PURAS sobre el proyecto v2. Ninguna muta su entrada.
 *
 * Las operaciones de rango (cortar, pegar, eliminar…) siguen la lógica de la
 * fase 1 sobre UNA pista: eliminar junta lo que queda ("ripple") y pegar
 * empuja lo que sigue. Las demás pistas no se tocan.
 */
import { newId } from '../audio/timeline';
import { nearbyBeats } from '../redes/dsp';
import { Clip, Project, Track, clipEnd, clipLength, sortClips } from './model';

/** Largo mínimo de un clip al recortarlo (≈ 1 ms a 48 kHz). */
export const MIN_CLIP = 48;

/** Lo copiado: clips con posición relativa al inicio del rango, y el largo del rango. */
export interface Clipboard {
  clips: Clip[];
  length: number;
}

const clampFades = (c: Clip): Clip => {
  const len = clipLength(c);
  const fadeIn = Math.max(0, Math.min(c.fadeIn, len));
  const fadeOut = Math.max(0, Math.min(c.fadeOut, len - fadeIn));
  return fadeIn === c.fadeIn && fadeOut === c.fadeOut ? c : { ...c, fadeIn, fadeOut };
};

/**
 * Parte de un clip que cae en [a, b) de la línea de tiempo, o null.
 * Conserva el fade de entrada solo si incluye el inicio, y el de salida solo si incluye el final.
 */
export function cutClip(c: Clip, a: number, b: number): Clip | null {
  const s = Math.max(a, c.position);
  const e = Math.min(b, clipEnd(c));
  if (e <= s) return null;
  const keepsStart = s === c.position;
  const keepsEnd = e === clipEnd(c);
  return clampFades({
    ...c,
    id: keepsStart && keepsEnd ? c.id : newId('clip'),
    srcStart: c.srcStart + (s - c.position),
    srcEnd: c.srcStart + (e - c.position),
    position: s,
    fadeIn: keepsStart ? c.fadeIn : 0,
    fadeOut: keepsEnd ? c.fadeOut : 0,
  });
}

/** Copia lo que hay en [a, b) de la pista. */
export function sliceTrack(t: Track, a: number, b: number): Clipboard {
  a = Math.max(0, Math.round(a));
  b = Math.max(a, Math.round(b));
  const clips: Clip[] = [];
  for (const c of t.clips) {
    const part = cutClip(c, a, b);
    if (part) clips.push({ ...part, id: newId('clip'), position: part.position - a });
  }
  return { clips, length: b - a };
}

/** Elimina [a, b) y corre hacia la izquierda lo que venía después. */
export function removeRange(t: Track, a: number, b: number): Track {
  a = Math.max(0, Math.round(a));
  b = Math.max(a, Math.round(b));
  const d = b - a;
  const clips: Clip[] = [];
  for (const c of t.clips) {
    const before = cutClip(c, -Infinity, a);
    const after = cutClip(c, b, Infinity);
    if (before) clips.push(before);
    if (after) clips.push({ ...after, position: after.position - d });
  }
  return { ...t, clips: sortClips(clips) };
}

/** Divide los clips que cruzan `pos`. */
export function splitTrackAt(t: Track, pos: number): Track {
  pos = Math.round(pos);
  const clips: Clip[] = [];
  for (const c of t.clips) {
    if (pos > c.position && pos < clipEnd(c)) {
      clips.push(cutClip(c, -Infinity, pos)!, cutClip(c, pos, Infinity)!);
    } else clips.push(c);
  }
  return { ...t, clips };
}

/** Inserta lo copiado en `pos` y empuja hacia la derecha lo que había desde ahí. */
export function insertClips(t: Track, pos: number, cb: Clipboard): Track {
  pos = Math.max(0, Math.round(pos));
  const split = splitTrackAt(t, pos);
  const moved = split.clips.map((c) => (c.position >= pos ? { ...c, position: c.position + cb.length } : c));
  const ins = cb.clips.map((c) => ({ ...c, id: newId('clip'), position: c.position + pos }));
  return { ...t, clips: sortClips([...moved, ...ins]) };
}

/** Reemplaza [a, b) por lo copiado. */
export const replaceRange = (t: Track, a: number, b: number, cb: Clipboard): Track =>
  insertClips(removeRange(t, a, b), a, cb);

/** Deja solo [a, b), movido al inicio. */
export function trimToRange(t: Track, a: number, b: number): Track {
  return { ...t, clips: sliceTrack(t, a, b).clips };
}

/* ---------- Clips individuales ---------- */

export function findClip(p: Project, clipId: string): { track: Track; clip: Clip } | null {
  for (const track of p.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) return { track, clip };
  }
  return null;
}

export function updateTrack(p: Project, trackId: string, fn: (t: Track) => Track): Project {
  return { ...p, tracks: p.tracks.map((t) => (t.id === trackId ? fn(t) : t)) };
}

export function updateClip(p: Project, clipId: string, fn: (c: Clip) => Clip): Project {
  return {
    ...p,
    tracks: p.tracks.map((t) =>
      t.clips.some((c) => c.id === clipId)
        ? { ...t, clips: sortClips(t.clips.map((c) => (c.id === clipId ? clampFades(fn(c)) : c))) }
        : t,
    ),
  };
}

export function removeClip(p: Project, clipId: string): Project {
  return { ...p, tracks: p.tracks.map((t) => ({ ...t, clips: t.clips.filter((c) => c.id !== clipId) })) };
}

/** Mueve un clip a `position` (≥ 0), opcionalmente a otra pista. */
export function moveClip(p: Project, clipId: string, position: number, toTrackId?: string): Project {
  const found = findClip(p, clipId);
  if (!found) return p;
  const target = toTrackId ?? found.track.id;
  const moved = { ...found.clip, position: Math.max(0, Math.round(position)) };
  const without = removeClip(p, clipId);
  return updateTrack(without, target, (t) => ({ ...t, clips: sortClips([...t.clips, moved]) }));
}

/**
 * Recorta un borde del clip llevándolo a `pos` (línea de tiempo), sin pasarse
 * del audio disponible en el source (`sourceLength`) ni dejarlo más corto que MIN_CLIP.
 */
export function trimClip(c: Clip, edge: 'start' | 'end', pos: number, sourceLength: number): Clip {
  pos = Math.round(pos);
  if (edge === 'start') {
    const min = c.position - c.srcStart; // no antes del inicio del source
    const max = clipEnd(c) - MIN_CLIP;
    const p = Math.max(0, min, Math.min(max, pos));
    return clampFades({ ...c, position: p, srcStart: c.srcStart + (p - c.position) });
  }
  const min = c.position + MIN_CLIP;
  const max = c.position + (sourceLength - c.srcStart);
  const e = Math.max(min, Math.min(max, pos));
  return clampFades({ ...c, srcEnd: c.srcStart + (e - c.position) });
}

/** Divide un clip en `pos`. Devuelve null si `pos` no cae dentro. */
export function splitClip(p: Project, clipId: string, pos: number): Project | null {
  const found = findClip(p, clipId);
  if (!found || pos <= found.clip.position || pos >= clipEnd(found.clip)) return null;
  return updateTrack(p, found.track.id, (t) => splitTrackAt(t, pos));
}

/** Duplica un clip justo después de sí mismo (en la misma pista, sin empujar nada). */
export function duplicateClip(p: Project, clipId: string): Project {
  const found = findClip(p, clipId);
  if (!found) return p;
  const copy = { ...found.clip, id: newId('clip'), position: clipEnd(found.clip) };
  return updateTrack(p, found.track.id, (t) => ({ ...t, clips: sortClips([...t.clips, copy]) }));
}

/* ---------- Imán (ajuste magnético) ---------- */

/** Puntos a los que se pega un clip: bordes de otros clips, marcadores, cursor y el 0. */
export function snapCandidates(p: Project, excludeClipId: string | null, cursor: number, near: number[] = []): number[] {
  const out = [0, cursor];
  // Beats de la grilla cerca de las posiciones que se están moviendo
  if (p.grid) for (const n of near) out.push(...nearbyBeats(p.grid, p.sampleRate, n, p.sampleRate * 2));
  for (const t of p.tracks) {
    for (const c of t.clips) {
      if (c.id === excludeClipId) continue;
      out.push(c.position, clipEnd(c));
    }
  }
  for (const m of p.markers) out.push(m.position);
  return out;
}

/** Devuelve el candidato más cercano a `pos` si está a menos de `threshold`, o `pos`. */
export function snap(pos: number, candidates: number[], threshold: number): number {
  let best = pos;
  let dist = threshold;
  for (const c of candidates) {
    const d = Math.abs(c - pos);
    if (d < dist) {
      dist = d;
      best = c;
    }
  }
  return best;
}

/**
 * Pega un clip que se mueve: prueba con su inicio y con su final, y usa el
 * ajuste más pequeño. Devuelve la nueva posición del inicio.
 */
export function snapClipPosition(start: number, length: number, candidates: number[], threshold: number): number {
  const a = snap(start, candidates, threshold);
  const b = snap(start + length, candidates, threshold) - length;
  const da = a === start ? Infinity : Math.abs(a - start);
  const db = b === start ? Infinity : Math.abs(b - start);
  if (da === Infinity && db === Infinity) return start;
  return da <= db ? a : b;
}

/* ---------- Frecuencia de muestreo ---------- */

/**
 * Reescala todas las posiciones al cambiar la frecuencia (ver timeline.rescaleSegments).
 * `lengthOf` da el largo del source ya re-muestreado. Los clips que quedan vacíos se descartan.
 */
export function rescaleProject(p: Project, ratio: number, lengthOf: (sourceId: string) => number, toRate: number): Project {
  const r = (v: number) => Math.round(v * ratio);
  const tracks = p.tracks.map((t) => {
    const clips: Clip[] = [];
    for (const c of t.clips) {
      const max = lengthOf(c.sourceId);
      const srcStart = Math.min(r(c.srcStart), max);
      const srcEnd = Math.min(r(c.srcEnd), max);
      if (srcEnd <= srcStart) continue;
      clips.push(clampFades({ ...c, srcStart, srcEnd, position: r(c.position), fadeIn: r(c.fadeIn), fadeOut: r(c.fadeOut) }));
    }
    const automation = t.automation?.map((l) => ({ ...l, points: l.points.map((pt) => ({ ...pt, pos: r(pt.pos) })) }));
    return { ...t, clips, ...(automation ? { automation } : {}) };
  });
  return {
    ...p,
    sampleRate: toRate,
    tracks,
    markers: p.markers.map((m) => ({ ...m, position: r(m.position) })),
    video: p.video ? { ...p.video, length: r(p.video.length) } : undefined,
  };
}

/**
 * Une clips contiguos que en realidad son un solo trozo del mismo source
 * (igual que `compact` en la fase 1), para que cortar/pegar no deje la pista llena de divisiones.
 */
export function compactTrack(t: Track): Track {
  const out: Clip[] = [];
  for (const c of t.clips) {
    const last = out[out.length - 1];
    if (
      last &&
      last.sourceId === c.sourceId &&
      clipEnd(last) === c.position &&
      last.srcEnd === c.srcStart &&
      last.gain === c.gain &&
      last.fadeOut === 0 &&
      c.fadeIn === 0
    ) {
      out[out.length - 1] = { ...last, srcEnd: c.srcEnd, fadeOut: c.fadeOut };
    } else out.push(c);
  }
  return out.length === t.clips.length ? t : { ...t, clips: out };
}

/* ---------- Marcadores ---------- */

/** Agrega un marcador en `pos` con el siguiente nombre libre ("M1", "M2"…). */
export function addMarker(p: Project, pos: number, name?: string): Project {
  const used = new Set(p.markers.map((m) => m.name));
  let n = p.markers.length + 1;
  while (!name && used.has(`M${n}`)) n++;
  const m = { id: newId('mk'), name: name ?? `M${n}`, position: Math.max(0, Math.round(pos)) };
  return { ...p, markers: [...p.markers, m].sort((a, b) => a.position - b.position) };
}

export const renameMarker = (p: Project, id: string, name: string): Project => ({
  ...p,
  markers: p.markers.map((m) => (m.id === id ? { ...m, name } : m)),
});

export const moveMarker = (p: Project, id: string, pos: number): Project => ({
  ...p,
  markers: p.markers
    .map((m) => (m.id === id ? { ...m, position: Math.max(0, Math.round(pos)) } : m))
    .sort((a, b) => a.position - b.position),
});

export const removeMarker = (p: Project, id: string): Project => ({ ...p, markers: p.markers.filter((m) => m.id !== id) });

/** Posición del marcador siguiente (estrictamente después de `pos`), o null. */
export function nextMarker(p: Project, pos: number): number | null {
  const m = p.markers.find((x) => x.position > pos + 1);
  return m ? m.position : null;
}

/** Posición del marcador anterior (estrictamente antes de `pos`), o null. */
export function prevMarker(p: Project, pos: number): number | null {
  const before = p.markers.filter((x) => x.position < pos - 1);
  return before.length ? before[before.length - 1].position : null;
}
