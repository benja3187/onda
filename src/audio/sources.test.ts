import { beforeEach, describe, expect, it } from 'vitest';
import { addSource, buildLevels, clearSources, fullSegment, getSource, peaks, pruneSources, rangeMinMax } from './sources';

describe('pruneSources', () => {
  beforeEach(clearSources);
  const mk = () => addSource('x', 48000, [new Float32Array(4)]);

  it('no borra un source recién creado que aún no está en el estado', () => {
    const a = mk();
    expect(pruneSources(new Set())).toEqual([]);
    expect(getSource(a.id)).toBeDefined();
  });

  it('borra un source que se usó y dejó de usarse', () => {
    const a = mk();
    const b = mk();
    pruneSources(new Set([a.id, b.id]));
    expect(pruneSources(new Set([b.id]))).toEqual([a.id]);
    expect(getSource(a.id)).toBeUndefined();
    expect(getSource(b.id)).toBeDefined();
  });

  it('mono se convierte en estéreo con copia independiente', () => {
    const a = mk();
    expect(a.channels.length).toBe(2);
    expect(a.channels[0]).not.toBe(a.channels[1]);
  });
});

describe('caché de picos', () => {
  // Generador pseudoaleatorio determinista
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const n = 50_000;
  // Ruido a ±0,5 para que el pico aislado de 0,999 sea el máximo
  const half = () => rnd() * 0.5;
  const ch = [Float32Array.from({ length: n }, half), Float32Array.from({ length: n }, half)];
  // Un pico aislado que el muestreo con salto se perdía
  ch[1][31_337] = 0.999;
  const levels = buildLevels(ch);

  const brute = (s0: number, s1: number) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const c of ch) {
      for (let i = s0; i < s1; i++) {
        lo = Math.min(lo, c[i]);
        hi = Math.max(hi, c[i]);
      }
    }
    return { lo, hi };
  };

  it('niveles 256/1024/4096 con el largo correcto', () => {
    expect(levels.map((l) => [l.block, l.min.length])).toEqual([
      [256, Math.ceil(n / 256)],
      [1024, Math.ceil(n / 1024)],
      [4096, Math.ceil(n / 4096)],
    ]);
  });

  it('rangeMinMax coincide con la fuerza bruta en rangos al azar', () => {
    for (let t = 0; t < 300; t++) {
      const a = Math.floor(Math.abs(rnd()) * n);
      const b = Math.min(n, a + 1 + Math.floor(Math.abs(rnd()) * 20_000));
      const acc = { lo: Infinity, hi: -Infinity };
      rangeMinMax(ch, levels, a, b, acc);
      expect(acc).toEqual(brute(a, b));
    }
  });

  it('peaks con zoom lejano no pierde el pico aislado', () => {
    clearSources();
    const src = addSource('p', 48000, ch);
    const width = 20;
    const spp = n / width;
    const { max } = peaks([fullSegment(src)], 0, spp, width);
    expect(Math.max(...max)).toBeCloseTo(0.999, 5);
  });
});
