/**
 * Planificación PURA de la reproducción: qué clips suenan desde `from` y cómo
 * se dibujan sus fades. El grafo de Web Audio (graph.ts) solo ejecuta esto, así
 * que la lógica delicada se prueba sin navegador.
 */
import { Clip, FadeCurve, Track, clipEnd, clipLength } from './model';

export interface ClipPlay {
  clip: Clip;
  /** Muestras desde el inicio de la reproducción hasta que empieza a sonar. */
  when: number;
  /** Muestra del source donde empieza. */
  offset: number;
  /** Cuántas muestras suena. */
  duration: number;
  /** Desde qué muestra DEL CLIP empieza (0 = desde su inicio). */
  startInClip: number;
}

/** Clips de la pista que suenan en [from, to). */
export function scheduleTrack(t: Track, from: number, to: number): ClipPlay[] {
  const out: ClipPlay[] = [];
  for (const clip of t.clips) {
    const a = Math.max(from, clip.position);
    const b = Math.min(to, clipEnd(clip));
    if (b <= a) continue;
    const startInClip = a - clip.position;
    out.push({ clip, when: a - from, offset: clip.srcStart + startInClip, duration: b - a, startInClip });
  }
  return out;
}

/** Forma del fade: x de 0 a 1 → ganancia de 0 a 1. */
export const fadeShape = (curve: FadeCurve, x: number) =>
  curve === 'linear' ? x : Math.sin((Math.max(0, Math.min(1, x)) * Math.PI) / 2);

/** Un tramo de fade a programar: desde `at` (muestras desde que suena) durante `length`, de x0 a x1. */
export interface FadeSegment {
  at: number;
  length: number;
  /** Posición en la curva al inicio y al final (0 = silencio, 1 = volumen pleno). */
  x0: number;
  x1: number;
}

/**
 * Tramos de fade para un clip que empieza a sonar en `startInClip`.
 * Si empieza a mitad de un fade, el tramo arranca desde ahí.
 * También devuelve el nivel inicial (0..1) en ese punto.
 */
export function fadeSegments(clip: Clip, startInClip: number): { initial: number; segments: FadeSegment[] } {
  const len = clipLength(clip);
  const segments: FadeSegment[] = [];
  const outStart = len - clip.fadeOut;
  let initial = 1;
  if (clip.fadeIn > 0 && startInClip < clip.fadeIn) {
    const x0 = startInClip / clip.fadeIn;
    initial = x0;
    segments.push({ at: 0, length: clip.fadeIn - startInClip, x0, x1: 1 });
  }
  if (clip.fadeOut > 0) {
    if (startInClip < outStart) {
      segments.push({ at: outStart - startInClip, length: clip.fadeOut, x0: 1, x1: 0 });
    } else {
      const x0 = (len - startInClip) / clip.fadeOut;
      initial = Math.min(initial, x0);
      segments.push({ at: 0, length: len - startInClip, x0, x1: 0 });
    }
  }
  return { initial, segments };
}

/** Valores de la curva para setValueCurveAtTime (multiplicados por la ganancia del clip). */
export function curveValues(seg: FadeSegment, curve: FadeCurve, gain: number, points = 64): Float32Array {
  const n = Math.max(2, points);
  const v = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = seg.x0 + ((seg.x1 - seg.x0) * i) / (n - 1);
    v[i] = gain * fadeShape(curve, x);
  }
  return v;
}
