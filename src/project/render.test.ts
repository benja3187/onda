import { describe, expect, it } from 'vitest';
import { Clip, newTrack } from './model';
import { renderTrackRange, trimmedLength } from './render';

const ones = (n: number) => [new Float32Array(n).fill(1), new Float32Array(n).fill(1)];
const clip = (position: number, len: number, extra: Partial<Clip> = {}): Clip => ({
  id: `c${position}`,
  sourceId: 'S',
  srcStart: 0,
  srcEnd: len,
  position,
  gain: 0,
  fadeIn: 0,
  fadeOut: 0,
  fadeCurve: 'linear',
  ...extra,
});
const get = () => ones(100);

describe('renderTrackRange', () => {
  it('copia clips con huecos en silencio', () => {
    const out = renderTrackRange(newTrack('t', [clip(2, 3)]), 0, 7, get);
    expect(Array.from(out[0])).toEqual([0, 0, 1, 1, 1, 0, 0]);
  });

  it('aplica ganancia y fades lineales', () => {
    const out = renderTrackRange(newTrack('t', [clip(0, 4, { gain: 20 * Math.log10(2), fadeIn: 2 })]), 0, 4, get);
    expect(Array.from(out[1]).map((v) => Math.round(v * 100) / 100)).toEqual([0, 1, 2, 2]);
    const out2 = renderTrackRange(newTrack('t', [clip(0, 4, { fadeOut: 2 })]), 0, 4, get);
    expect(Array.from(out2[0])).toEqual([1, 1, 1, 0.5]);
  });

  it('suma clips superpuestos y respeta el rango', () => {
    const out = renderTrackRange(newTrack('t', [clip(0, 4), clip(2, 4)]), 1, 5, get);
    expect(Array.from(out[0])).toEqual([1, 2, 2, 1]);
  });
});

describe('renderTrackRange (copia directa)', () => {
  it('clip simple después de uno con fade se copia igual', () => {
    const out = renderTrackRange(newTrack('t', [clip(0, 2, { fadeIn: 2 }), clip(2, 2)]), 0, 4, get);
    expect(Array.from(out[0])).toEqual([0, 0.5, 1, 1]);
  });
});

describe('trimmedLength', () => {
  it('corta el silencio de la cola pero no antes del final del proyecto', () => {
    const a = new Float32Array([1, 1, 0.5, 0.001, 0, 0]);
    expect(trimmedLength([a, a], 2)).toBe(4);
    expect(trimmedLength([a, a], 2, -40)).toBe(3);
    expect(trimmedLength([new Float32Array(6), new Float32Array(6)], 2)).toBe(2);
  });
});
