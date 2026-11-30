import { denoise } from '../redes/dsp';

/**
 * Procesos sobre muestras. Reciben canales y devuelven canales NUEVOS
 * (nunca mutan la entrada), así el audio original queda intacto.
 */
export type Channels = Float32Array[];
export type Processor = (ch: Channels, sampleRate: number) => Channels;

const map = (ch: Channels, fn: (v: number, i: number, n: number) => number): Channels =>
  ch.map((c) => {
    const out = new Float32Array(c.length);
    const n = c.length;
    for (let i = 0; i < n; i++) out[i] = fn(c[i], i, n);
    return out;
  });

/** Curva de fade "equal power" (suena más natural que lineal). */
const curve = (x: number) => Math.sin((x * Math.PI) / 2);

export const fadeIn: Processor = (ch) => map(ch, (v, i, n) => v * curve(n <= 1 ? 1 : i / (n - 1)));

export const fadeOut: Processor = (ch) =>
  map(ch, (v, i, n) => v * curve(n <= 1 ? 0 : 1 - i / (n - 1)));

export const silence: Processor = (ch) => ch.map((c) => new Float32Array(c.length));

export const reverse: Processor = (ch) => ch.map((c) => c.slice().reverse());

export const gainDb =
  (db: number): Processor =>
  (ch) => {
    const g = Math.pow(10, db / 20);
    return map(ch, (v) => v * g);
  };

export function peakOf(ch: Channels): number {
  let p = 0;
  for (const c of ch) for (let i = 0; i < c.length; i++) p = Math.max(p, Math.abs(c[i]));
  return p;
}

/** Normaliza el pico a `targetDb` (por defecto -1 dBFS). */
export const normalize =
  (targetDb = -1): Processor =>
  (ch) => {
    const p = peakOf(ch);
    if (p === 0) return ch.map((c) => c.slice());
    const g = Math.pow(10, targetDb / 20) / p;
    return map(ch, (v) => v * g);
  };

/**
 * Descripción serializable de un proceso, para mandarlo a un Web Worker
 * (las funciones no se pueden enviar con postMessage).
 */
export type FxSpec =
  | { name: 'fadeIn' | 'fadeOut' | 'silence' | 'reverse' }
  | { name: 'normalize'; db: number }
  | { name: 'gain'; db: number }
  | { name: 'denoise'; amount: number };

export function fxFromSpec(spec: FxSpec): Processor {
  switch (spec.name) {
    case 'fadeIn':
      return fadeIn;
    case 'fadeOut':
      return fadeOut;
    case 'silence':
      return silence;
    case 'reverse':
      return reverse;
    case 'normalize':
      return normalize(spec.db);
    case 'gain':
      return gainDb(spec.db);
    case 'denoise':
      return (ch) => denoise(ch, spec.amount);
  }
}
