import { describe, expect, it } from 'vitest';
import { SFX, SFX_TYPES, generateSfx } from './sfx';
import { addMarker, nextMarker, prevMarker, removeMarker, renameMarker, moveMarker } from './ops';
import { emptyProject } from './model';

const peak = (ch: Float32Array[]) => Math.max(...ch.map((c) => c.reduce((m, v) => Math.max(m, Math.abs(v)), 0)));
const rms = (c: Float32Array) => Math.sqrt(c.reduce((s, v) => s + v * v, 0) / c.length);

describe('generador de SFX', () => {
  const sr = 8000;

  it.each(SFX_TYPES)('%s: largo correcto, suena, sin NaN y pico según intensidad', (type) => {
    const ch = generateSfx(type, { ...SFX[type].def, intensity: 100 }, sr);
    expect(ch).toHaveLength(2);
    expect(ch[0].length).toBe(Math.round(SFX[type].def.duration * sr));
    expect(ch[0].every((v) => Number.isFinite(v))).toBe(true);
    expect(peak(ch)).toBeCloseTo(Math.pow(10, -1 / 20), 2);
    expect(rms(ch[0]) + rms(ch[1])).toBeGreaterThan(0.01);
  });

  it('menos intensidad = más bajo', () => {
    const hi = generateSfx('whoosh', { duration: 1, pitch: 0, intensity: 100 }, sr);
    const lo = generateSfx('whoosh', { duration: 1, pitch: 0, intensity: 0 }, sr);
    expect(peak(lo)).toBeCloseTo(Math.pow(10, -18 / 20), 2);
    expect(peak(hi)).toBeGreaterThan(peak(lo) * 5);
  });

  it('determinista con la misma semilla y distinto con otra', () => {
    const a = generateSfx('glitch', { duration: 0.5, pitch: 0, intensity: 70, seed: 3 }, sr);
    const b = generateSfx('glitch', { duration: 0.5, pitch: 0, intensity: 70, seed: 3 }, sr);
    const c = generateSfx('glitch', { duration: 0.5, pitch: 0, intensity: 70, seed: 4 }, sr);
    expect(Array.from(a[0])).toEqual(Array.from(b[0]));
    expect(Array.from(a[0])).not.toEqual(Array.from(c[0]));
  });

  it('la duración se acota al rango del tipo', () => {
    expect(generateSfx('pop', { duration: 99, pitch: 0, intensity: 50 }, sr)[0].length).toBe(SFX.pop.max * sr);
  });

  it('beep: 1 kHz (subir 12 semitonos = 2 kHz)', () => {
    const cross = (c: Float32Array) => c.reduce((n, v, i) => n + (i && c[i - 1] < 0 && v >= 0 ? 1 : 0), 0);
    const b = generateSfx('beep', { duration: 1, pitch: 0, intensity: 50 }, 48000);
    const b2 = generateSfx('beep', { duration: 1, pitch: 12, intensity: 50 }, 48000);
    expect(cross(b[0])).toBeGreaterThan(995);
    expect(cross(b[0])).toBeLessThan(1005);
    expect(cross(b2[0])).toBeGreaterThan(1990);
  });
});

describe('marcadores', () => {
  it('agregar con nombres M1, M2… ordenados por posición; renombrar, mover y quitar', () => {
    let p = emptyProject('p', 1000);
    p = addMarker(p, 500);
    p = addMarker(p, 100);
    expect(p.markers.map((m) => `${m.name}@${m.position}`)).toEqual(['M2@100', 'M1@500']);
    p = renameMarker(p, p.markers[0].id, 'Coro');
    p = moveMarker(p, p.markers[0].id, 900);
    expect(p.markers.map((m) => m.name)).toEqual(['M1', 'Coro']);
    p = removeMarker(p, p.markers[0].id);
    expect(p.markers.map((m) => m.name)).toEqual(['Coro']);
  });

  it('siguiente y anterior', () => {
    let p = emptyProject('p', 1000);
    p = addMarker(addMarker(addMarker(p, 100), 300), 600);
    expect(nextMarker(p, 0)).toBe(100);
    expect(nextMarker(p, 100)).toBe(300);
    expect(nextMarker(p, 700)).toBeNull();
    expect(prevMarker(p, 600)).toBe(300);
    expect(prevMarker(p, 50)).toBeNull();
  });
});
