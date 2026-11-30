/**
 * Respaldo del proyecto completo en un archivo `.onda.zip` (para pasarlo entre
 * el iPhone y el PC, o guardarlo fuera del navegador).
 *
 * Contenido:
 *   onda.json          proyecto + lista de audios y video
 *   audio/<id>.wav     cada source, WAV de 32 bits flotante (sin pérdida)
 *   video/<archivo>    el video de referencia, tal cual
 *
 * Se arma y se lee por partes (fflate en modo streaming). El audio va sin
 * comprimir (no se gana casi nada y es mucho más rápido).
 */
import { Unzip, UnzipInflate, UnzipPassThrough, Zip, ZipDeflate, ZipPassThrough, strFromU8, strToU8 } from 'fflate';
import { Project, VideoRef, projectSourceIds } from './model';

export const BACKUP_FORMAT = 'onda-backup';

export interface BackupSource {
  id: string;
  name: string;
  sampleRate: number;
  channels: Float32Array[];
}

export interface BackupVideo {
  ref: VideoRef;
  type: string;
  data: Blob;
}

interface Manifest {
  format: typeof BACKUP_FORMAT;
  version: 1;
  createdAt: string;
  project: Project;
  sources: { id: string; name: string; sampleRate: number; file: string }[];
  video?: { file: string; type: string; ref: VideoRef };
}

/* ---------- WAV flotante ---------- */

/** Cabecera de WAV IEEE float de 32 bits, estéreo. */
export function wavFloatHeader(frames: number, sampleRate: number, channels = 2): Uint8Array {
  const bytes = frames * channels * 4;
  const b = new Uint8Array(44);
  const v = new DataView(b.buffer);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + bytes, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 3, true); // 3 = IEEE float
  v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * channels * 4, true);
  v.setUint16(32, channels * 4, true);
  v.setUint16(34, 32, true);
  str(36, 'data');
  v.setUint32(40, bytes, true);
  return b;
}

/** Muestras intercaladas de [from, to) como bytes little-endian. */
export function interleave(ch: Float32Array[], from: number, to: number): Uint8Array {
  const n = Math.max(0, to - from);
  const out = new Float32Array(n * ch.length);
  for (let i = 0; i < n; i++) for (let c = 0; c < ch.length; c++) out[i * ch.length + c] = ch[c][from + i];
  // Float32Array usa el orden de bytes de la máquina: en navegadores y PCs es little-endian.
  return new Uint8Array(out.buffer);
}

/** Lee un WAV (float 32 o PCM 16) recorriendo sus bloques. */
export function parseWav(data: Uint8Array): { sampleRate: number; channels: Float32Array[] } {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const tag = (o: number) => String.fromCharCode(data[o], data[o + 1], data[o + 2], data[o + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('No es un WAV');
  let o = 12;
  let fmt = 1;
  let nch = 2;
  let sr = 48000;
  let bits = 16;
  while (o + 8 <= data.length) {
    const id = tag(o);
    const size = v.getUint32(o + 4, true);
    const body = o + 8;
    if (id === 'fmt ') {
      fmt = v.getUint16(body, true);
      nch = v.getUint16(body + 2, true);
      sr = v.getUint32(body + 4, true);
      bits = v.getUint16(body + 14, true);
    } else if (id === 'data') {
      const bps = bits / 8;
      const frames = Math.floor(Math.min(size, data.length - body) / (bps * nch));
      const chans = Array.from({ length: nch }, () => new Float32Array(frames));
      for (let i = 0; i < frames; i++) {
        for (let c = 0; c < nch; c++) {
          const p = body + (i * nch + c) * bps;
          chans[c][i] = fmt === 3 ? v.getFloat32(p, true) : v.getInt16(p, true) / 0x8000;
        }
      }
      return { sampleRate: sr, channels: chans };
    }
    o = body + size + (size % 2);
  }
  throw new Error('WAV sin datos');
}

/* ---------- Escribir ---------- */

const FRAMES_PER_CHUNK = 1 << 16;
const tick = () => new Promise((r) => setTimeout(r, 0));

/**
 * Arma el `.onda.zip`. `onData` recibe los trozos del zip a medida que salen
 * (el que llama los junta en un Blob). `onProgress` recibe 0..1.
 */
export async function writeBackup(
  project: Project,
  getSource: (id: string) => BackupSource | undefined,
  video: BackupVideo | null,
  onData: (chunk: Uint8Array) => void,
  onProgress?: (p: number) => void,
): Promise<void> {
  const ids = [...projectSourceIds(project)];
  const sources = ids.map(getSource).filter((s): s is BackupSource => !!s);
  const totalFrames = sources.reduce((n, s) => n + s.channels[0].length, 0) + (video ? video.data.size / 8 : 0);
  let doneFrames = 0;

  let failure: Error | null = null;
  let finished!: () => void;
  const end = new Promise<void>((res) => (finished = res));
  const zip = new Zip((err, chunk, final) => {
    if (err) failure = err;
    else onData(chunk);
    if (final || err) finished();
  });

  const manifest: Manifest = {
    format: BACKUP_FORMAT,
    version: 1,
    createdAt: new Date().toISOString(),
    project,
    sources: sources.map((s) => ({ id: s.id, name: s.name, sampleRate: s.sampleRate, file: `audio/${s.id}.wav` })),
    ...(video ? { video: { file: `video/${safeName(video.ref.name)}`, type: video.type, ref: video.ref } } : {}),
  };
  const json = new ZipDeflate('onda.json', { level: 6 });
  zip.add(json);
  json.push(strToU8(JSON.stringify(manifest)), true);

  for (const s of sources) {
    const f = new ZipPassThrough(`audio/${s.id}.wav`);
    zip.add(f);
    const n = s.channels[0].length;
    f.push(wavFloatHeader(n, s.sampleRate, 2));
    const ch = [s.channels[0], s.channels[1] ?? s.channels[0]];
    for (let a = 0; a < n; a += FRAMES_PER_CHUNK) {
      const b = Math.min(n, a + FRAMES_PER_CHUNK);
      f.push(interleave(ch, a, b), b >= n);
      doneFrames += b - a;
      onProgress?.(Math.min(1, doneFrames / totalFrames));
      await tick(); // no congelar la interfaz
    }
    if (n === 0) f.push(new Uint8Array(0), true);
  }

  if (video) {
    const f = new ZipPassThrough(manifest.video!.file);
    zip.add(f);
    const reader = video.data.stream().getReader();
    let pending: Uint8Array | null = null;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (pending) f.push(pending);
      pending = value;
      doneFrames += value.byteLength / 8;
      onProgress?.(Math.min(1, doneFrames / totalFrames));
    }
    f.push(pending ?? new Uint8Array(0), true);
  }

  zip.end();
  await end;
  if (failure) throw failure;
  onProgress?.(1);
}

const safeName = (n: string) => n.replace(/[\\/:*?"<>|]/g, '_') || 'video';

/* ---------- Leer ---------- */

export interface BackupContent {
  project: Project;
  sources: BackupSource[];
  video: BackupVideo | null;
}

/** Lee un `.onda.zip` a partir de sus trozos (p. ej. `file.stream()`). */
export async function readBackup(chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>): Promise<BackupContent> {
  const files = new Map<string, Uint8Array[]>();
  const done = new Set<string>();
  const unzip = new Unzip((file) => {
    const parts: Uint8Array[] = [];
    files.set(file.name, parts);
    file.ondata = (err, data, final) => {
      if (err) throw err;
      parts.push(data);
      if (final) done.add(file.name);
    };
    file.start();
  });
  unzip.register(UnzipPassThrough);
  unzip.register(UnzipInflate);
  for await (const c of chunks) unzip.push(c);
  unzip.push(new Uint8Array(0), true);

  const join = (parts: Uint8Array[]) => {
    const n = parts.reduce((s, p) => s + p.byteLength, 0);
    const out = new Uint8Array(n);
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.byteLength;
    }
    return out;
  };
  const get = (name: string) => {
    const parts = files.get(name);
    if (!parts || !done.has(name)) throw new Error(`Falta ${name} en el respaldo`);
    return parts;
  };

  if (!files.has('onda.json')) throw new Error('Este archivo no es un respaldo de Onda (.onda.zip)');
  const manifest = JSON.parse(strFromU8(join(get('onda.json')))) as Manifest;
  if (manifest.format !== BACKUP_FORMAT) throw new Error('Este archivo no es un respaldo de Onda');
  const sources = manifest.sources.map((m) => {
    const wav = parseWav(join(get(m.file)));
    return { id: m.id, name: m.name, sampleRate: wav.sampleRate, channels: wav.channels };
  });
  const video = manifest.video
    ? { ref: manifest.video.ref, type: manifest.video.type, data: new Blob(get(manifest.video.file) as BlobPart[], { type: manifest.video.type }) }
    : null;
  return { project: manifest.project, sources, video };
}
