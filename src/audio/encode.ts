import { Mp3Encoder } from '@breezystack/lamejs';

/** WAV PCM 16-bit estéreo. `onProgress` recibe 0..1 (se usa desde el worker). */
export function encodeWav(ch: Float32Array[], sampleRate: number, onProgress?: (p: number) => void): Blob {
  const n = ch[0].length;
  const numCh = ch.length;
  const bytes = n * numCh * 2;
  const buf = new ArrayBuffer(44 + bytes);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + bytes, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, numCh, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * numCh * 2, true);
  v.setUint16(32, numCh * 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, bytes, true);
  let o = 44;
  const every = 1 << 18;
  for (let i = 0; i < n; i++) {
    if (onProgress && i % every === 0) onProgress(i / n);
    for (let c = 0; c < numCh; c++) {
      const s = Math.max(-1, Math.min(1, ch[c][i]));
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      o += 2;
    }
  }
  onProgress?.(1);
  return new Blob([buf], { type: 'audio/wav' });
}

const toInt16 = (f: Float32Array) => {
  const out = new Int16Array(f.length);
  for (let i = 0; i < f.length; i++) {
    const s = Math.max(-1, Math.min(1, f[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
};

/** MP3 estéreo. Se procesa por bloques y cede el hilo para no congelar la UI. */
export async function encodeMp3(
  ch: Float32Array[],
  sampleRate: number,
  kbps = 192,
  onProgress?: (p: number) => void,
): Promise<Blob> {
  const enc = new Mp3Encoder(2, sampleRate, kbps);
  const l = toInt16(ch[0]);
  const r = toInt16(ch[1]);
  const block = 1152 * 200;
  const parts: BlobPart[] = [];
  for (let i = 0; i < l.length; i += block) {
    const out = enc.encodeBuffer(l.subarray(i, i + block), r.subarray(i, i + block));
    if (out.length) parts.push(new Uint8Array(out));
    onProgress?.(i / l.length);
    await new Promise((res) => setTimeout(res, 0));
  }
  const end = enc.flush();
  if (end.length) parts.push(new Uint8Array(end));
  onProgress?.(1);
  return new Blob(parts, { type: 'audio/mpeg' });
}
