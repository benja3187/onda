import { describe, expect, it } from 'vitest';
import { EFFECTS, EFFECT_TYPES, GateDSP, distortionCurve, matchingPreset, newEffect, param, reverbImpulse } from './effects';

describe('catálogo de efectos', () => {
  it('todos los presets usan parámetros que existen y están en rango', () => {
    for (const t of EFFECT_TYPES) {
      const def = EFFECTS[t];
      for (const [name, values] of Object.entries(def.presets)) {
        for (const [k, v] of Object.entries(values)) {
          const p = def.params.find((x) => x.key === k);
          expect(p, `${t}/${name}/${k}`).toBeDefined();
          expect(v).toBeGreaterThanOrEqual(p!.min);
          expect(v).toBeLessThanOrEqual(p!.max);
        }
      }
      for (const p of def.params) expect(p.def >= p.min && p.def <= p.max, `${t}.${p.key}`).toBe(true);
    }
  });

  it('newEffect con preset y matchingPreset', () => {
    const e = newEffect('reverb', 'Catedral');
    expect(e.params.decay).toBe(5.5);
    expect(matchingPreset(e)).toBe('Catedral');
    expect(matchingPreset({ ...e, params: { ...e.params, decay: 3 } })).toBeNull();
  });

  it('param acota valores fuera de rango', () => {
    const e = newEffect('delay');
    expect(param({ ...e, params: { ...e.params, feedback: 500 } }, 'feedback')).toBe(95);
  });
});

describe('DSP', () => {
  it('distorsión: curva impar, de -1 a 1 y más dura con más intensidad', () => {
    const soft = distortionCurve(0, 101);
    const hard = distortionCurve(100, 101);
    expect(hard[0]).toBeCloseTo(-1);
    expect(hard[100]).toBeCloseTo(1);
    expect(hard[50]).toBeCloseTo(0);
    expect(hard[60]).toBeGreaterThan(soft[60]);
  });

  it('reverb: largo = pre-delay + duración, silencio en el pre-delay, cae ~60 dB', () => {
    const [l, r] = reverbImpulse(1000, 2, 50, 7);
    expect(l.length).toBe(50 + 2000);
    const peak = (a: Float32Array) => Math.max(...Array.from(a).map(Math.abs));
    expect(peak(l.subarray(0, 50))).toBe(0);
    expect(peak(l.subarray(50, 150))).toBeGreaterThan(0.5);
    expect(peak(l.subarray(1950))).toBeLessThan(0.002);
    expect(l[60]).not.toBe(r[60]); // estéreo decorrelacionado
    // Determinista
    expect(reverbImpulse(1000, 2, 50, 7)[0][100]).toBe(l[100]);
  });

  it('puerta de ruido: deja pasar lo fuerte y baja lo débil', () => {
    const g = new GateDSP(1000);
    const n = 400;
    const input = new Float32Array(n);
    for (let i = 0; i < n; i++) input[i] = (i < 200 ? 0.001 : 0.5) * (i % 2 ? 1 : -1); // -60 dB y luego -6 dB
    const out = new Float32Array(n);
    g.process([input], [out], { threshold: -40, attack: 1, release: 50, range: -80 });
    expect(Math.abs(out[190])).toBeLessThan(0.0001);
    expect(Math.abs(out[390])).toBeGreaterThan(0.45);
  });
});
