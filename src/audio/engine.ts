import { Segment, segLength } from './timeline';
import { getSource } from './sources';

/**
 * Motor de reproducción sobre Web Audio API.
 * Cada segmento se agenda como un AudioBufferSourceNode con su offset, así no
 * hay que "renderizar" la línea de tiempo para escucharla.
 */
class AudioEngine {
  private _ctx: AudioContext | null = null;
  private nodes: AudioBufferSourceNode[] = [];
  private buffers = new Map<string, AudioBuffer>();
  private startedAt = 0;
  private startPos = 0;
  private endPos = 0;
  private endTimer: number | null = null;
  playing = false;
  onEnded: (() => void) | null = null;

  get ctx(): AudioContext {
    if (!this._ctx) {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      this._ctx = new AC({ latencyHint: 'interactive' });
    }
    return this._ctx;
  }

  get sampleRate() {
    return this.ctx.sampleRate;
  }

  /** iOS exige reanudar el audio dentro de un toque del usuario. */
  async unlock() {
    if (this.ctx.state !== 'running') await this.ctx.resume();
  }

  private bufferFor(sourceId: string): AudioBuffer | null {
    const cached = this.buffers.get(sourceId);
    if (cached) return cached;
    const src = getSource(sourceId);
    if (!src) return null;
    const b = this.ctx.createBuffer(2, src.channels[0].length, src.sampleRate);
    b.copyToChannel(src.channels[0] as Float32Array<ArrayBuffer>, 0);
    b.copyToChannel(src.channels[1] as Float32Array<ArrayBuffer>, 1);
    this.buffers.set(sourceId, b);
    return b;
  }

  forget(sourceId?: string) {
    if (sourceId) this.buffers.delete(sourceId);
    else this.buffers.clear();
  }

  /** Reproduce la línea de tiempo desde `from` hasta `to` (muestras). */
  async play(segs: Segment[], from: number, to?: number) {
    await this.unlock();
    this.stop(false);
    const sr = this.sampleRate;
    const ctx = this.ctx;
    const when0 = ctx.currentTime + 0.05;
    let t = 0;
    let end = to ?? Infinity;
    let total = 0;
    for (const s of segs) total += segLength(s);
    end = Math.min(end, total);
    for (const s of segs) {
      const len = segLength(s);
      const a = Math.max(from, t);
      const b = Math.min(end, t + len);
      if (b > a) {
        const buf = this.bufferFor(s.sourceId);
        if (buf) {
          const node = ctx.createBufferSource();
          node.buffer = buf;
          node.connect(ctx.destination);
          node.start(when0 + (a - from) / sr, (s.start + (a - t)) / sr, (b - a) / sr);
          this.nodes.push(node);
        }
      }
      t += len;
    }
    this.startedAt = when0;
    this.startPos = from;
    this.endPos = end;
    this.playing = true;
    const ms = ((end - from) / sr) * 1000 + 80;
    this.endTimer = window.setTimeout(() => this.stop(true), ms);
  }

  stop(notify = true) {
    if (this.endTimer) window.clearTimeout(this.endTimer);
    this.endTimer = null;
    for (const n of this.nodes) {
      try {
        n.stop();
      } catch {
        /* ya detenido */
      }
      n.disconnect();
    }
    this.nodes = [];
    const was = this.playing;
    this.playing = false;
    if (notify && was) this.onEnded?.();
  }

  /** Posición actual de reproducción en muestras. */
  position(): number {
    if (!this.playing) return this.startPos;
    const p = this.startPos + Math.max(0, this.ctx.currentTime - this.startedAt) * this.sampleRate;
    return Math.min(p, this.endPos);
  }
}

export const engine = new AudioEngine();

/**
 * Re-muestrea canales a otra frecuencia con OfflineAudioContext (calidad del navegador).
 * Se usa al abrir un proyecto guardado con una frecuencia distinta a la del dispositivo.
 */
export async function resampleChannels(ch: Float32Array[], fromRate: number, toRate: number): Promise<Float32Array[]> {
  if (fromRate === toRate) return ch;
  const OAC: typeof OfflineAudioContext = window.OfflineAudioContext || (window as any).webkitOfflineAudioContext;
  const outLen = Math.max(1, Math.round((ch[0].length * toRate) / fromRate));
  const off = new OAC(ch.length, outLen, toRate);
  const inBuf = off.createBuffer(ch.length, ch[0].length, fromRate);
  ch.forEach((c, i) => inBuf.copyToChannel(c as Float32Array<ArrayBuffer>, i));
  const node = off.createBufferSource();
  node.buffer = inBuf;
  node.connect(off.destination);
  node.start();
  const rendered: AudioBuffer = await new Promise((res, rej) => {
    off.oncomplete = (e) => res(e.renderedBuffer);
    const p = off.startRendering();
    if (p && typeof p.catch === 'function') p.catch(rej);
  });
  const out: Float32Array[] = [];
  for (let c = 0; c < rendered.numberOfChannels; c++) out.push(rendered.getChannelData(c).slice());
  return out;
}

/** Decodifica audio o video (extrae la pista de audio) a la frecuencia del proyecto. */
export async function decodeFile(file: File): Promise<Float32Array[]> {
  const data = await file.arrayBuffer();
  const ctx = engine.ctx;
  const buf: AudioBuffer = await new Promise((res, rej) => {
    // Forma con callbacks: compatible con Safari antiguos.
    const p = ctx.decodeAudioData(data, res, rej);
    if (p && typeof (p as Promise<AudioBuffer>).catch === 'function') (p as Promise<AudioBuffer>).catch(rej);
  });
  const out: Float32Array[] = [];
  for (let c = 0; c < buf.numberOfChannels; c++) out.push(buf.getChannelData(c).slice());
  return out;
}
