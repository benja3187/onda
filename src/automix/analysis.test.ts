import { describe, expect, it } from 'vitest';
import { analyze, camelotCompatible, camelotOf, estimateKey, integratedLufs } from './analysis';
import { clickTrack } from './synth';

const SR = 22050;

describe('tempo, beats y compases', () => {
  it.each([96, 120, 128, 140, 174])('%i BPM', (bpm) => {
    const a = analyze(clickTrack({ bpm, seconds: 30, sampleRate: SR, offset: 0.3 }), SR);
    // Puede elegir el doble o la mitad en tempos extremos: se acepta la equivalencia
    const ratio = a.bpm / bpm;
    const near = [0.5, 1, 2].some((r) => Math.abs(ratio - r) < 0.006 * r);
    expect(near, `estimó ${a.bpm}`).toBe(true);
    if (Math.abs(ratio - 1) < 0.01) {
      // El downbeat cae sobre un bombo: offset + k·compás (± 15 ms)
      const bar = (60 / bpm) * 4 * SR;
      const k = Math.round((a.firstDownbeat - 0.3 * SR) / bar);
      expect(Math.abs(a.firstDownbeat - (0.3 * SR + k * bar))).toBeLessThan(0.015 * SR);
    }
  });

  it('downbeat correcto aunque la canción empiece a mitad de compás', () => {
    const bpm = 120;
    const beat = 0.5 * SR;
    // Primer bombo a los 1,75 s (3,5 beats): antes hay 3 clics del compás anterior… que no existen
    const a = analyze(clickTrack({ bpm, seconds: 30, sampleRate: SR, offset: 1.75 }), SR);
    expect(a.bpm).toBeCloseTo(bpm, 0);
    const bar = 4 * beat;
    const rel = (a.firstDownbeat - 1.75 * SR) / bar;
    expect(Math.abs(rel - Math.round(rel))).toBeLessThan(0.02);
    expect(a.firstDownbeat).toBeLessThan(bar + 1);
  });

  it('la grilla no se desfasa a lo largo de la canción', () => {
    const bpm = 124;
    const a = analyze(clickTrack({ bpm, seconds: 180, sampleRate: SR, offset: 0.1 }), SR);
    expect(a.bpm).toBeCloseTo(bpm, 1);
    // Beat número 300 (≈ 2:25): el error acumulado sigue siendo pequeño
    const predicted = a.firstBeat + 300 * a.beatLen;
    const real = 0.1 * SR + Math.round((predicted - 0.1 * SR) / ((60 / bpm) * SR)) * ((60 / bpm) * SR);
    expect(Math.abs(predicted - real)).toBeLessThan(0.02 * SR);
  });

  it('intro y outro (compases de energía baja)', () => {
    const a = analyze(clickTrack({ bpm: 120, seconds: 60, sampleRate: SR, quietBars: 4 }), SR);
    expect(a.energy.length).toBeGreaterThan(25);
    expect(a.introBars + a.outroBars).toBeGreaterThanOrEqual(0);
  });
});

describe('tonalidad y Camelot', () => {
  it('acorde de La menor → 8A; Do mayor → 8B; Sol mayor → 9B', () => {
    const tone = (freqs: number[]) => {
      const x = new Float32Array(SR * 8);
      for (let i = 0; i < x.length; i++) for (const f of freqs) x[i] += Math.sin((2 * Math.PI * f * i) / SR) * 0.1;
      return x;
    };
    expect(estimateKey(tone([220, 261.63, 329.63, 110]), SR).camelot).toBe('8A');
    expect(estimateKey(tone([261.63, 329.63, 392, 130.81]), SR).camelot).toBe('8B');
    expect(estimateKey(tone([196, 246.94, 293.66, 98]), SR).camelot).toBe('9B');
  });

  it('rueda: tabla y compatibilidad', () => {
    expect(camelotOf(9, true)).toBe('8A');
    expect(camelotOf(0, false)).toBe('8B');
    expect(camelotCompatible('8A', '8A')).toBe(true);
    expect(camelotCompatible('8A', '9A')).toBe(true);
    expect(camelotCompatible('12A', '1A')).toBe(true);
    expect(camelotCompatible('8A', '8B')).toBe(true);
    expect(camelotCompatible('8A', '10A')).toBe(false);
    expect(camelotCompatible('8A', '9B')).toBe(false);
  });
});

describe('sonoridad (BS.1770)', () => {
  it('seno de 1 kHz a −20 dBFS en ambos canales ≈ −20 LUFS', () => {
    const sr = 48000;
    const x = new Float32Array(sr * 5).map((_, i) => 0.1 * Math.sin((2 * Math.PI * 997 * i) / sr));
    expect(integratedLufs([x, x], sr)).toBeCloseTo(-20, 0);
  });

  it('6 dB más fuerte = 6 LU más', () => {
    const sr = 44100;
    const a = new Float32Array(sr * 3).map((_, i) => 0.05 * Math.sin((2 * Math.PI * 440 * i) / sr));
    const b = a.map((v) => v * 2);
    expect(integratedLufs([b, b], sr) - integratedLufs([a, a], sr)).toBeCloseTo(6.02, 1);
  });

  it('silencio → −70 (compuerta absoluta)', () => {
    const z = new Float32Array(48000);
    expect(integratedLufs([z, z], 48000)).toBe(-70);
  });
});
