import { describe, expect, it } from 'vitest';
import { Clip, newTrack } from './model';
import { curveValues, fadeSegments, fadeShape, scheduleTrack } from './schedule';

const clip = (position: number, srcStart: number, srcEnd: number, extra: Partial<Clip> = {}): Clip => ({
  id: `c${position}`,
  sourceId: 'S',
  srcStart,
  srcEnd,
  position,
  gain: 0,
  fadeIn: 0,
  fadeOut: 0,
  fadeCurve: 'linear',
  ...extra,
});

describe('scheduleTrack', () => {
  const t = newTrack('t', [clip(0, 0, 100), clip(150, 1000, 1050)]);

  it('desde el inicio suena todo', () => {
    expect(scheduleTrack(t, 0, Infinity).map((p) => [p.when, p.offset, p.duration])).toEqual([
      [0, 0, 100],
      [150, 1000, 50],
    ]);
  });

  it('desde la mitad de un clip empieza con offset', () => {
    expect(scheduleTrack(t, 60, Infinity).map((p) => [p.when, p.offset, p.duration, p.startInClip])).toEqual([
      [0, 60, 40, 60],
      [90, 1000, 50, 0],
    ]);
  });

  it('respeta el final de la reproducción (selección)', () => {
    expect(scheduleTrack(t, 0, 160).map((p) => p.duration)).toEqual([100, 10]);
    expect(scheduleTrack(t, 100, 150)).toEqual([]);
  });
});

describe('fades', () => {
  it('fade in + fade out desde el inicio', () => {
    const { initial, segments } = fadeSegments(clip(0, 0, 100, { fadeIn: 10, fadeOut: 20 }), 0);
    expect(initial).toBe(0);
    expect(segments).toEqual([
      { at: 0, length: 10, x0: 0, x1: 1 },
      { at: 80, length: 20, x0: 1, x1: 0 },
    ]);
  });

  it('empezar a mitad del fade in', () => {
    const { initial, segments } = fadeSegments(clip(0, 0, 100, { fadeIn: 10 }), 5);
    expect(initial).toBe(0.5);
    expect(segments).toEqual([{ at: 0, length: 5, x0: 0.5, x1: 1 }]);
  });

  it('empezar a mitad del fade out', () => {
    const { initial, segments } = fadeSegments(clip(0, 0, 100, { fadeOut: 20 }), 90);
    expect(initial).toBe(0.5);
    expect(segments).toEqual([{ at: 0, length: 10, x0: 0.5, x1: 0 }]);
  });

  it('sin fades: nivel pleno y nada que programar', () => {
    expect(fadeSegments(clip(0, 0, 100), 30)).toEqual({ initial: 1, segments: [] });
  });

  it('curvas: lineal y de igual potencia', () => {
    expect(fadeShape('linear', 0.5)).toBe(0.5);
    expect(fadeShape('equalPower', 0.5)).toBeCloseTo(Math.SQRT1_2);
    const v = curveValues({ at: 0, length: 10, x0: 0, x1: 1 }, 'linear', 2, 5);
    expect(Array.from(v)).toEqual([0, 0.5, 1, 1.5, 2]);
  });
});
