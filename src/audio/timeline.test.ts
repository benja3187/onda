import { describe, expect, it } from 'vitest';
import { Segment, compact, referencedSourceIds, insertAt, removeRange, replaceRange, sliceRange, splitAt, totalLength } from './timeline';

const seg = (sourceId: string, start: number, end: number): Segment => ({ id: `${sourceId}${start}`, sourceId, start, end });
const flat = (segs: Segment[]) => segs.map((s) => `${s.sourceId}:${s.start}-${s.end}`);

describe('timeline', () => {
  const base = [seg('A', 0, 100), seg('B', 0, 50)];

  it('largo total', () => expect(totalLength(base)).toBe(150));

  it('slice cruza segmentos', () => {
    expect(flat(sliceRange(base, 90, 110))).toEqual(['A:90-100', 'B:0-10']);
  });

  it('eliminar junta lo que queda', () => {
    const r = removeRange(base, 10, 120);
    expect(flat(r)).toEqual(['A:0-10', 'B:20-50']);
    expect(totalLength(r)).toBe(40);
  });

  it('insertar en medio', () => {
    const r = insertAt(base, 50, [seg('C', 5, 15)]);
    expect(flat(r)).toEqual(['A:0-50', 'C:5-15', 'A:50-100', 'B:0-50']);
  });

  it('reemplazar', () => {
    const r = replaceRange(base, 0, 100, [seg('C', 0, 10)]);
    expect(flat(r)).toEqual(['C:0-10', 'B:0-50']);
  });

  it('compact une contiguos', () => {
    expect(flat(compact(splitAt(base, 30)))).toEqual(['A:0-100', 'B:0-50']);
  });

  it('cortar y pegar devuelve el original', () => {
    const clip = sliceRange(base, 20, 70);
    const cut = removeRange(base, 20, 70);
    expect(flat(compact(insertAt(cut, 20, clip)))).toEqual(flat(base));
  });

  it('rangos fuera de límites se ajustan', () => {
    expect(flat(sliceRange(base, -10, 999))).toEqual(['A:0-100', 'B:0-50']);
    expect(sliceRange(base, 80, 40)).toEqual([]);
  });
});

describe('referencedSourceIds', () => {
  it('junta ids de todas las listas e ignora nulos', () => {
    const ids = referencedSourceIds([[seg('A', 0, 1)], null, [seg('B', 0, 1), seg('A', 5, 9)], undefined]);
    expect([...ids].sort()).toEqual(['A', 'B']);
  });
});
