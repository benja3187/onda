import { beforeEach, describe, expect, it } from 'vitest';
import { addSource, clearSources, getSource, pruneSources } from './sources';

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
