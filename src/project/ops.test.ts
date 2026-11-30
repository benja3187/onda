import { describe, expect, it } from 'vitest';
import { Clip, Project, audibleTracks, emptyProject, migrateV1, newTrack, projectLength, trackLength } from './model';
import {
  compactTrack,
  cutClip,
  duplicateClip,
  findClip,
  insertClips,
  moveClip,
  removeRange,
  replaceRange,
  rescaleProject,
  sliceTrack,
  snap,
  snapCandidates,
  snapClipPosition,
  splitClip,
  trimClip,
  trimToRange,
  updateClip,
} from './ops';

const clip = (sourceId: string, srcStart: number, srcEnd: number, position: number, extra: Partial<Clip> = {}): Clip => ({
  id: `${sourceId}@${position}`,
  sourceId,
  srcStart,
  srcEnd,
  position,
  gain: 0,
  fadeIn: 0,
  fadeOut: 0,
  fadeCurve: 'equalPower',
  ...extra,
});
const flat = (clips: Clip[]) => clips.map((c) => `${c.sourceId}:${c.srcStart}-${c.srcEnd}@${c.position}`);
// Pista: A en [0,100), hueco, B en [150,200)
const track = () => newTrack('t', [clip('A', 0, 100, 0), clip('B', 0, 50, 150)]);
const project = (): Project => ({ ...emptyProject('p', 48000), tracks: [track(), newTrack('t2', [clip('C', 0, 30, 10)])] });

describe('migración v1 → v2', () => {
  it('segmentos consecutivos pasan a clips en una pista', () => {
    const p = migrateV1({
      version: 1,
      name: 'x',
      sampleRate: 44100,
      segments: [
        { id: 's1', sourceId: 'A', start: 10, end: 60 },
        { id: 's2', sourceId: 'B', start: 0, end: 20 },
      ],
    });
    expect(p.version).toBe(2);
    expect(p.tracks).toHaveLength(1);
    expect(flat(p.tracks[0].clips)).toEqual(['A:10-60@0', 'B:0-20@50']);
    expect(p.tracks[0].clips[0].id).toBe('s1');
    expect(projectLength(p)).toBe(70);
    expect(p.sampleRate).toBe(44100);
  });

  it('proyecto vacío queda sin pistas', () => {
    expect(migrateV1({ version: 1, name: 'x', sampleRate: 48000, segments: [] }).tracks).toEqual([]);
  });
});

describe('operaciones de rango (una pista)', () => {
  it('cutClip conserva fades solo en los extremos incluidos', () => {
    const c = clip('A', 0, 100, 0, { fadeIn: 10, fadeOut: 20 });
    expect(cutClip(c, 0, 50)).toMatchObject({ srcStart: 0, srcEnd: 50, fadeIn: 10, fadeOut: 0 });
    expect(cutClip(c, 50, 200)).toMatchObject({ srcStart: 50, srcEnd: 100, position: 50, fadeIn: 0, fadeOut: 20 });
    expect(cutClip(c, 200, 300)).toBeNull();
  });

  it('sliceTrack copia con posiciones relativas y conserva huecos', () => {
    const cb = sliceTrack(track(), 90, 170);
    expect(flat(cb.clips)).toEqual(['A:90-100@0', 'B:0-20@60']);
    expect(cb.length).toBe(80);
  });

  it('removeRange junta lo que queda (ripple)', () => {
    const t = removeRange(track(), 50, 160);
    expect(flat(t.clips)).toEqual(['A:0-50@0', 'B:10-50@50']);
    expect(trackLength(t)).toBe(90);
  });

  it('insertClips divide en el punto y empuja lo que sigue', () => {
    const t = insertClips(track(), 40, { clips: [clip('X', 0, 10, 0)], length: 10 });
    expect(flat(t.clips)).toEqual(['A:0-40@0', 'X:0-10@40', 'A:40-100@50', 'B:0-50@160']);
  });

  it('cortar + pegar en el mismo lugar deja el audio igual', () => {
    const t0 = track();
    const cb = sliceTrack(t0, 20, 170);
    const t1 = compactTrack(insertClips(removeRange(t0, 20, 170), 20, cb));
    expect(trackLength(t1)).toBe(trackLength(t0));
    expect(flat(t1.clips).join()).toBe('A:0-100@0,B:0-50@150');
  });

  it('replaceRange y trimToRange', () => {
    expect(flat(replaceRange(track(), 0, 100, { clips: [clip('X', 0, 5, 0)], length: 5 }).clips)).toEqual([
      'X:0-5@0',
      'B:0-50@55',
    ]);
    expect(flat(trimToRange(track(), 90, 160).clips)).toEqual(['A:90-100@0', 'B:0-10@60']);
  });
});

describe('clips', () => {
  it('mover a otra pista y no antes de 0', () => {
    const p0 = project();
    const p = moveClip(p0, 'C@10', -50, p0.tracks[0].id);
    const found = findClip(p, 'C@10')!;
    expect(found.clip.position).toBe(0);
    expect(found.track.id).toBe(p0.tracks[0].id);
    expect(p.tracks[1].clips).toHaveLength(0);
  });

  it('mover dentro de la misma pista reordena', () => {
    const p = moveClip(project(), 'A@0', 300);
    expect(flat(p.tracks[0].clips)).toEqual(['B:0-50@150', 'A:0-100@300']);
  });

  it('recortar inicio no pasa del audio disponible ni del 0', () => {
    const c = clip('A', 20, 100, 50);
    expect(trimClip(c, 'start', 0, 1000)).toMatchObject({ position: 30, srcStart: 0 });
    expect(trimClip(c, 'start', 70, 1000)).toMatchObject({ position: 70, srcStart: 40, srcEnd: 100 });
    expect(trimClip(clip('A', 100, 200, 10), 'start', -500, 1000)).toMatchObject({ position: 0, srcStart: 90 });
  });

  it('recortar final no pasa del largo del source ni deja el clip vacío', () => {
    const c = clip('A', 20, 100, 50);
    expect(trimClip(c, 'end', 10_000, 300).srcEnd).toBe(300);
    expect(trimClip(c, 'end', 0, 300).srcEnd).toBe(20 + 48);
  });

  it('recortar acorta los fades si no caben', () => {
    const t = trimClip(clip('A', 0, 1000, 0, { fadeIn: 400, fadeOut: 400 }), 'end', 500, 1000);
    expect(t.fadeIn + t.fadeOut).toBeLessThanOrEqual(500);
  });

  it('dividir y duplicar', () => {
    expect(flat(splitClip(project(), 'A@0', 30)!.tracks[0].clips)).toEqual(['A:0-30@0', 'A:30-100@30', 'B:0-50@150']);
    expect(splitClip(project(), 'A@0', 0)).toBeNull();
    expect(flat(duplicateClip(project(), 'B@150').tracks[0].clips)).toContain('B:0-50@200');
  });

  it('updateClip ajusta fades imposibles', () => {
    const p = updateClip(project(), 'A@0', (c) => ({ ...c, fadeIn: 80, fadeOut: 80 }));
    const c = findClip(p, 'A@0')!.clip;
    expect(c.fadeIn).toBe(80);
    expect(c.fadeOut).toBe(20);
  });
});

describe('imán', () => {
  it('pega al candidato más cercano dentro del umbral', () => {
    expect(snap(103, [0, 100, 150], 5)).toBe(100);
    expect(snap(120, [0, 100, 150], 5)).toBe(120);
  });

  it('candidatos incluyen bordes de otros clips, cursor y marcadores', () => {
    const p = { ...project(), markers: [{ id: 'm', name: 'm', position: 77 }] };
    const c = snapCandidates(p, 'A@0', 33);
    expect(c).toEqual(expect.arrayContaining([0, 33, 150, 200, 10, 40, 77]));
    expect(c).not.toContain(100);
  });

  it('un clip se pega por su inicio o por su final', () => {
    expect(snapClipPosition(147, 30, [150], 5)).toBe(150);
    expect(snapClipPosition(118, 30, [150], 5)).toBe(120);
    expect(snapClipPosition(60, 30, [150], 5)).toBe(60);
  });
});

describe('mezcla', () => {
  it('mute y solo', () => {
    const p = project();
    p.tracks[0] = { ...p.tracks[0], mute: true };
    expect(audibleTracks(p).map((t) => t.name)).toEqual(['t2']);
    p.tracks[0] = { ...p.tracks[0], mute: false, solo: true };
    expect(audibleTracks(p).map((t) => t.name)).toEqual(['t']);
  });
});

describe('rescaleProject', () => {
  it('escala posiciones, fades y marcadores', () => {
    const p0 = { ...project(), markers: [{ id: 'm', name: 'm', position: 441 }] };
    p0.tracks[0] = newTrack('t', [clip('A', 441, 882, 441, { fadeIn: 441 })]);
    const p = rescaleProject(p0, 48000 / 44100, () => 10_000, 48000);
    expect(flat(p.tracks[0].clips)).toEqual(['A:480-960@480']);
    expect(p.tracks[0].clips[0].fadeIn).toBe(480);
    expect(p.markers[0].position).toBe(480);
    expect(p.sampleRate).toBe(48000);
  });
});
