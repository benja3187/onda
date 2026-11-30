import { describe, expect, it } from 'vitest';
import { denoise, duckingPoints, integratedLufs, limit, longSilences, maxShortTermLufs, nearbyBeats, normalizeForSocial, truePeakDb } from './dsp';

const SR = 48000;
const sine = (f: number, amp: number, secs: number, sr = SR, phase = 0) =>
  new Float32Array(Math.round(secs * sr)).map((_, i) => amp * Math.sin((2 * Math.PI * f * i) / sr + phase));

describe('true peak', () => {
  it('seno lento: igual al pico de muestra', () => {
    const x = sine(100, 0.5, 1);
    expect(truePeakDb([x])).toBeCloseTo(20 * Math.log10(0.5), 1);
  });

  it('seno a fs/4 desfasado 45°: el pico real supera al de muestra (~+3 dB)', () => {
    const x = sine(SR / 4, 0.5, 0.2, SR, Math.PI / 4);
    const sample = 20 * Math.log10(Math.max(...Array.from(x).map(Math.abs)));
    const tp = truePeakDb([x]);
    expect(tp - sample).toBeGreaterThan(2.5);
    expect(tp).toBeCloseTo(20 * Math.log10(0.5), 0);
  });
});

describe('sonoridad', () => {
  it('corto plazo máximo detecta la parte fuerte', () => {
    const x = new Float32Array(SR * 10);
    x.set(sine(1000, 0.5, 3), SR * 5); // 3 s fuertes
    for (let i = 0; i < SR * 5; i++) x[i] = 0.01 * Math.sin((2 * Math.PI * 1000 * i) / SR);
    expect(maxShortTermLufs([x, x], SR)).toBeGreaterThan(integratedLufs([x, x], SR));
  });
});

describe('limitador y normalización para redes', () => {
  it('limita el pico sin cambiar lo que está por debajo', () => {
    const x = sine(200, 0.3, 1);
    x[SR / 2] = 1.5; // golpe
    const [y] = limit([x], SR, -1);
    expect(Math.max(...Array.from(y).map(Math.abs))).toBeLessThanOrEqual(Math.pow(10, -1 / 20) + 1e-6);
    expect(y[SR / 10]).toBeCloseTo(x[SR / 10], 5); // lejos del golpe, intacto
  });

  it('−14 LUFS y pico real ≤ −1 dBTP', () => {
    // Música "fuerte" con picos: seno + transitorios
    const x = sine(220, 0.2, 6);
    for (let k = 0; k < 6 * 4; k++) x[k * SR * 0.25] = 0.95;
    const out = normalizeForSocial([x, x.slice()], SR, -14, -1);
    expect(integratedLufs(out, SR)).toBeGreaterThan(-14.6);
    expect(integratedLufs(out, SR)).toBeLessThan(-13.4);
    expect(truePeakDb(out)).toBeLessThanOrEqual(-0.95);
  });
});

describe('ducking', () => {
  it('baja la música mientras hay voz y vuelve después', () => {
    const v = new Float32Array(SR * 6);
    v.set(sine(300, 0.3, 2), SR * 2); // voz de 2 s a 4 s
    const pts = duckingPoints([v], SR, { depth: 12, threshold: -40, attackMs: 100, releaseMs: 300, holdMs: 200 });
    expect(pts.map((p) => p.value)).toEqual([0, -12, -12, 0]);
    expect(pts[0].pos).toBeCloseTo(SR * 1.9, -3);
    expect(pts[1].pos).toBeCloseTo(SR * 2, -3);
    expect(pts[2].pos).toBeCloseTo(SR * 4, -3);
    expect(pts[3].pos).toBeCloseTo(SR * 4.3, -3);
  });

  it('pausas cortas (respiraciones) no suben la música', () => {
    const v = new Float32Array(SR * 6);
    v.set(sine(300, 0.3, 1), SR * 1);
    v.set(sine(300, 0.3, 1), SR * 2.15); // pausa de 150 ms
    const pts = duckingPoints([v], SR, { depth: 10, threshold: -40, attackMs: 50, releaseMs: 200, holdMs: 250 });
    expect(pts.filter((p) => p.value === 0)).toHaveLength(2); // un solo tramo
  });
});

describe('reducción de ruido', () => {
  it('baja el ruido y conserva la señal', () => {
    let seed = 3;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    const n = SR * 3;
    const sig = sine(440, 0.3, 3);
    // Silencio con ruido el primer segundo, señal después
    const x = new Float32Array(n).map((_, i) => rnd() * 0.02 + (i > SR ? sig[i] : 0));
    const [y] = denoise([x], 0.9);
    const rms = (a: Float32Array, s: number, e: number) => Math.sqrt(a.subarray(s, e).reduce((t, v) => t + v * v, 0) / (e - s));
    expect(rms(y, SR * 0.2, SR * 0.8)).toBeLessThan(rms(x, SR * 0.2, SR * 0.8) * 0.4); // ruido −8 dB o más
    expect(rms(y, SR * 1.5, SR * 2.5)).toBeGreaterThan(rms(x, SR * 1.5, SR * 2.5) * 0.85); // señal casi intacta
  });
});

describe('silencios largos', () => {
  it('encuentra solo los largos y deja aire', () => {
    const x = new Float32Array(SR * 5).fill(0.2);
    x.fill(0, SR * 1, SR * 2.5); // 1,5 s
    x.fill(0, SR * 3, SR * 3.3); // 0,3 s (corto)
    const s = longSilences([x], SR, -50, 700, 150);
    expect(s).toHaveLength(1);
    expect(s[0][0] / SR).toBeCloseTo(1.15, 2);
    expect(s[0][1] / SR).toBeCloseTo(2.35, 2);
  });
});

describe('grilla', () => {
  it('beats cercanos para el imán', () => {
    expect(nearbyBeats({ bpm: 120, offset: 100 }, 1000, 1200, 300)).toEqual([1100]);
    expect(nearbyBeats({ bpm: 120, offset: 0 }, 1000, 1000, 600)).toEqual([500, 1000, 1500]);
  });
});
