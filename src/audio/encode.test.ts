import { describe, expect, it } from 'vitest';
import { encodeWav } from './encode';

describe('encodeWav', () => {
  it('cabecera RIFF/WAVE correcta para PCM 16-bit estéreo', async () => {
    const n = 10;
    const blob = encodeWav([new Float32Array(n).fill(0.5), new Float32Array(n).fill(-1)], 44100);
    const v = new DataView(await blob.arrayBuffer());
    const str = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
    expect(blob.size).toBe(44 + n * 2 * 2);
    expect(str(0)).toBe('RIFF');
    expect(v.getUint32(4, true)).toBe(36 + n * 4);
    expect(str(8)).toBe('WAVE');
    expect(str(12)).toBe('fmt ');
    expect(v.getUint16(20, true)).toBe(1); // PCM
    expect(v.getUint16(22, true)).toBe(2); // canales
    expect(v.getUint32(24, true)).toBe(44100);
    expect(v.getUint32(28, true)).toBe(44100 * 4); // byte rate
    expect(v.getUint16(32, true)).toBe(4); // block align
    expect(v.getUint16(34, true)).toBe(16);
    expect(str(36)).toBe('data');
    expect(v.getUint32(40, true)).toBe(n * 4);
    // Primer frame: L=0.5, R=-1 (intercalado)
    expect(v.getInt16(44, true)).toBe(Math.trunc(0.5 * 0x7fff));
    expect(v.getInt16(46, true)).toBe(-0x8000);
  });

  it('recorta valores fuera de [-1, 1]', async () => {
    const blob = encodeWav([Float32Array.from([2]), Float32Array.from([-3])], 48000);
    const v = new DataView(await blob.arrayBuffer());
    expect(v.getInt16(44, true)).toBe(0x7fff);
    expect(v.getInt16(46, true)).toBe(-0x8000);
  });
});
