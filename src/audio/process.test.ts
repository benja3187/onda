import { describe, expect, it } from 'vitest';
import { fadeIn, fadeOut, fxFromSpec, gainDb, normalize, peakOf, reverse, silence } from './process';

const ch = (...v: number[]) => [Float32Array.from(v), Float32Array.from(v.map((x) => -x))];
const arr = (f: Float32Array) => Array.from(f);

describe('process', () => {
  it('fade in empieza en 0 y termina en el valor original', () => {
    const out = fadeIn(ch(1, 1, 1, 1, 1), 48000);
    expect(out[0][0]).toBe(0);
    expect(out[0][4]).toBeCloseTo(1);
    // monótono creciente
    for (let i = 1; i < 5; i++) expect(out[0][i]).toBeGreaterThanOrEqual(out[0][i - 1]);
  });

  it('fade out termina en 0', () => {
    const out = fadeOut(ch(1, 1, 1, 1, 1), 48000);
    expect(out[0][0]).toBeCloseTo(1);
    expect(out[1][4]).toBeCloseTo(0);
  });

  it('fades con 1 muestra no producen NaN', () => {
    expect(arr(fadeIn(ch(0.5), 48000)[0])).toEqual([0.5]);
    expect(arr(fadeOut(ch(0.5), 48000)[0])).toEqual([0]);
  });

  it('normalizar lleva el pico a -1 dBFS', () => {
    const out = normalize(-1)(ch(0.1, -0.25, 0.2), 48000);
    expect(peakOf(out)).toBeCloseTo(Math.pow(10, -1 / 20), 5);
  });

  it('normalizar silencio no divide por cero', () => {
    expect(arr(normalize()(ch(0, 0), 48000)[0])).toEqual([0, 0]);
  });

  it('ganancia +6 dB casi duplica', () => {
    expect(gainDb(6)(ch(0.25), 48000)[0][0]).toBeCloseTo(0.25 * 1.9953, 3);
  });

  it('invertir da vuelta el orden', () => {
    expect(arr(reverse(ch(1, 2, 3), 48000)[0])).toEqual([3, 2, 1]);
  });

  it('silenciar deja todo en cero y mismo largo', () => {
    const out = silence(ch(1, 2, 3), 48000);
    expect(arr(out[0])).toEqual([0, 0, 0]);
  });

  it('ningún proceso muta la entrada', () => {
    const input = ch(0.1, 0.5, -0.3);
    const copy = input.map((c) => c.slice());
    for (const p of [fadeIn, fadeOut, normalize(), gainDb(3), reverse, silence]) {
      const out = p(input, 48000);
      expect(out[0]).not.toBe(input[0]);
    }
    expect(input.map(arr)).toEqual(copy.map(arr));
  });
});

describe('fxFromSpec', () => {
  it('construye el mismo proceso que la función directa', () => {
    const input = ch(0.1, 0.5, -0.3);
    expect(Array.from(fxFromSpec({ name: 'gain', db: 3 })(input, 1)[0])).toEqual(Array.from(gainDb(3)(input, 1)[0]));
    expect(Array.from(fxFromSpec({ name: 'reverse' })(input, 1)[0])).toEqual([-0.3, 0.5, 0.1].map(Math.fround));
  });
});
