import { describe, expect, it } from 'vitest';
import { BackupSource, interleave, parseWav, readBackup, wavFloatHeader, writeBackup } from './backup';
import { addMarker } from './ops';
import { emptyProject, newClip, newTrack } from './model';

const src = (id: string, n: number, sr = 48000): BackupSource => ({
  id,
  name: `${id}.wav`,
  sampleRate: sr,
  channels: [Float32Array.from({ length: n }, (_, i) => Math.sin(i / 7) * 0.5), Float32Array.from({ length: n }, (_, i) => -i / n)],
});

describe('WAV flotante', () => {
  it('ida y vuelta exacta', () => {
    const s = src('a', 1000);
    const bytes = new Uint8Array([...wavFloatHeader(1000, 48000), ...interleave(s.channels, 0, 1000)]);
    const back = parseWav(bytes);
    expect(back.sampleRate).toBe(48000);
    expect(Array.from(back.channels[0])).toEqual(Array.from(s.channels[0]));
    expect(Array.from(back.channels[1])).toEqual(Array.from(s.channels[1]));
  });
});

describe('respaldo .onda.zip', () => {
  it('guarda y recupera proyecto, audios y video sin pérdidas', async () => {
    const a = src('srcA', 200_000); // más de un trozo
    const b = src('srcB', 10, 44100);
    let p = { ...emptyProject('Mi tema', 48000), tracks: [newTrack('t', [newClip('srcA', 0, 200_000, 0)]), newTrack('s', [newClip('srcB', 0, 10, 5)], 'sfx')] };
    p = addMarker(p, 1234, 'Coro');
    p = { ...p, video: { id: 'v1', name: 'clip.mp4', length: 96000 } };
    const videoBytes = new Uint8Array(300_000).map((_, i) => i % 251);
    const chunks: Uint8Array[] = [];
    const progress: number[] = [];
    await writeBackup(
      p,
      (id) => ({ srcA: a, srcB: b })[id],
      { ref: p.video!, type: 'video/mp4', data: new Blob([videoBytes]) },
      (c) => chunks.push(c),
      (x) => progress.push(x),
    );
    expect(progress.at(-1)).toBe(1);
    // Leer en trozos de tamaño arbitrario (como un stream de archivo)
    const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let o = 0;
    for (const c of chunks) {
      all.set(c, o);
      o += c.length;
    }
    const pieces: Uint8Array[] = [];
    for (let i = 0; i < all.length; i += 65_537) pieces.push(all.subarray(i, i + 65_537));
    const back = await readBackup(pieces);
    expect(back.project).toEqual(p);
    expect(back.sources.map((s) => s.id).sort()).toEqual(['srcA', 'srcB']);
    const ra = back.sources.find((s) => s.id === 'srcA')!;
    expect(ra.channels[0].length).toBe(200_000);
    expect(ra.channels[1][123_456]).toBe(a.channels[1][123_456]);
    expect(back.sources.find((s) => s.id === 'srcB')!.sampleRate).toBe(44100);
    const v = new Uint8Array(await back.video!.data.arrayBuffer());
    expect(v.length).toBe(videoBytes.length);
    expect(v[299_999]).toBe(videoBytes[299_999]);
  });

  it('rechaza un zip que no es de Onda', async () => {
    await expect(readBackup([new Uint8Array([1, 2, 3])])).rejects.toThrow();
  });
});
