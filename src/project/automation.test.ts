import { describe, expect, it } from 'vitest';
import { newEffect } from './effects';
import { emptyProject, newTrack } from './model';
import {
  activeLanes,
  addPoint,
  autoEvents,
  automatableTargets,
  editLane,
  fromUnit,
  laneFor,
  movePoint,
  pruneLanes,
  removePoint,
  targetInfo,
  toUnit,
  valueAt,
} from './automation';
import { rescaleProject } from './ops';

const pts = [
  { pos: 100, value: 0 },
  { pos: 200, value: 10 },
];

describe('curvas', () => {
  it('valueAt interpola y mantiene los extremos', () => {
    expect(valueAt([], 50, 3)).toBe(3);
    expect(valueAt(pts, 0, 3)).toBe(0);
    expect(valueAt(pts, 150, 3)).toBe(5);
    expect(valueAt(pts, 999, 3)).toBe(10);
  });

  it('autoEvents desde la mitad: valor inicial interpolado y rampa al siguiente punto', () => {
    expect(autoEvents(pts, 150, 1000, 0)).toEqual([
      { at: 0, value: 5, ramp: false },
      { at: 50, value: 10, ramp: true },
    ]);
  });

  it('autoEvents corta en el final de la reproducción', () => {
    expect(autoEvents(pts, 0, 150, 0)).toEqual([
      { at: 0, value: 0, ramp: false },
      { at: 100, value: 0, ramp: true },
      { at: 150, value: 5, ramp: true },
    ]);
  });

  it('escala log para frecuencias', () => {
    const info = { label: '', min: 20, max: 20000, def: 1000, unit: 'Hz', log: true };
    expect(fromUnit(0.5, info)).toBeCloseTo(632.46, 1);
    expect(toUnit(fromUnit(0.3, info), info)).toBeCloseTo(0.3);
  });
});

describe('edición', () => {
  const fx = newEffect('lowpass');
  const base = () => ({ ...emptyProject('p', 1000), tracks: [{ ...newTrack('t'), effects: [fx] }] });

  it('objetivos: volumen, paneo y parámetros automatizables de los efectos', () => {
    const keys = automatableTargets(base().tracks[0]).map((t) => (t.kind === 'fx' ? t.param : t.kind));
    expect(keys).toEqual(['volume', 'pan', 'freq', 'q']);
  });

  it('agregar, mover (reordena) y quitar puntos; acota al rango', () => {
    let p = base();
    const t = p.tracks[0];
    const info = targetInfo(t, { kind: 'volume' })!;
    p = editLane(p, t.id, { kind: 'volume' }, (l) => addPoint(l, { pos: 300, value: -6 }, info));
    p = editLane(p, t.id, { kind: 'volume' }, (l) => addPoint(l, { pos: 100, value: 99 }, info));
    let lane = laneFor(p.tracks[0], { kind: 'volume' })!;
    expect(lane.points).toEqual([
      { pos: 100, value: 6 },
      { pos: 300, value: -6 },
    ]);
    p = editLane(p, t.id, { kind: 'volume' }, (l) => movePoint(l, 0, { pos: 500, value: 0 }, info));
    lane = laneFor(p.tracks[0], { kind: 'volume' })!;
    expect(lane.points.map((q) => q.pos)).toEqual([300, 500]);
    p = editLane(p, t.id, { kind: 'volume' }, (l) => removePoint(removePoint(l, 0), 0));
    expect(laneFor(p.tracks[0], { kind: 'volume' })).toBeUndefined();
  });

  it('al borrar el efecto se quitan sus curvas', () => {
    let p = base();
    const t = p.tracks[0];
    const target = { kind: 'fx' as const, effectId: fx.id, param: 'freq' };
    p = editLane(p, t.id, target, (l) => addPoint(l, { pos: 0, value: 500 }, targetInfo(t, target)!));
    expect(activeLanes(p.tracks[0])).toHaveLength(1);
    const pruned = pruneLanes({ ...p.tracks[0], effects: [] });
    expect(pruned.automation).toEqual([]);
  });

  it('re-muestreo escala las posiciones de los puntos', () => {
    let p = base();
    const t = p.tracks[0];
    p = editLane(p, t.id, { kind: 'pan' }, (l) => addPoint(l, { pos: 441, value: 0.5 }, targetInfo(t, { kind: 'pan' })!));
    const r = rescaleProject(p, 48000 / 44100, () => 0, 48000);
    expect(r.tracks[0].automation![0].points[0].pos).toBe(480);
  });
});
