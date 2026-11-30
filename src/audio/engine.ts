import { Project, projectLength } from '../project/model';
import { Source, getSource, setSourceAdopter } from './sources';
import { Graph, buildGraph, readPeak, updateMix } from './graph';

/**
 * Motor de reproducción: arma el grafo del proyecto (graph.ts) en el
 * AudioContext y lo programa desde el cursor. Cada source vive UNA vez en
 * memoria, dentro de su AudioBuffer.
 */
class AudioEngine {
  private _ctx: AudioContext | null = null;
  private graph: Graph | null = null;
  private startedAt = 0;
  private startPos = 0;
  private endPos = 0;
  private endTimer: number | null = null;
  private peakBuf = new Float32Array(1024);
  /** Para descartar un `play` viejo si llega otro mientras se arma el grafo (es asíncrono). */
  private token = 0;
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

  /**
   * Convierte un source en AudioBuffer y reemplaza sus canales por los del
   * buffer: el audio queda una sola vez en memoria.
   */
  adopt(src: Source) {
    if (src.buffer) return;
    const n = Math.max(1, src.channels[0].length);
    const buf = this.ctx.createBuffer(2, n, src.sampleRate);
    buf.copyToChannel(src.channels[0] as Float32Array<ArrayBuffer>, 0);
    buf.copyToChannel(src.channels[1] as Float32Array<ArrayBuffer>, 1);
    src.buffer = buf;
    src.channels = [buf.getChannelData(0), buf.getChannelData(1)];
  }

  getBuffer = (id: string) => getSource(id)?.buffer;

  /** Reproduce el proyecto desde `from` hasta `to` (muestras). */
  async play(project: Project, from: number, to?: number) {
    await this.unlock();
    this.stop(false);
    const token = ++this.token;
    const sr = this.sampleRate;
    const end = Math.min(to ?? Infinity, projectLength(project));
    if (end <= from) return;
    // Margen para armar el grafo (los efectos con worklet tardan un poco la primera vez)
    const when0 = this.ctx.currentTime + 0.08;
    const graph = await buildGraph(this.ctx, project, from, end, when0, this.getBuffer, { meters: true });
    if (token !== this.token) {
      graph.dispose();
      return;
    }
    this.graph = graph;
    // Lo que se oye va retrasado la latencia del grafo (efecto de tono): el cabezal también.
    this.startedAt = when0 + graph.latency;
    this.startPos = from;
    this.endPos = end;
    this.playing = true;
    const ms = (this.startedAt - this.ctx.currentTime) * 1000 + ((end - from) / sr) * 1000 + 120;
    this.endTimer = window.setTimeout(() => this.stop(true), ms);
  }

  /** Vuelve a armar el grafo sin cortar (efectos o automatización cambiaron mientras suena). */
  async restart(project: Project, to?: number) {
    if (!this.playing) return;
    await this.play(project, Math.round(this.position()), to);
  }

  /** Cambios de mezcla en vivo (volumen, paneo, mute/solo, maestro). */
  mix(project: Project) {
    if (this.graph) updateMix(this.graph, project);
  }

  /** Niveles pico (0..1) por pista y del maestro, para los medidores. */
  levels(): { master: number; tracks: Map<string, number> } {
    const tracks = new Map<string, number>();
    if (!this.graph || !this.playing) return { master: 0, tracks };
    for (const [id, n] of this.graph.tracks) if (n.meter) tracks.set(id, readPeak(n.meter, this.peakBuf));
    return { master: this.graph.meter ? readPeak(this.graph.meter, this.peakBuf) : 0, tracks };
  }

  stop(notify = true) {
    this.token++;
    if (this.endTimer) window.clearTimeout(this.endTimer);
    this.endTimer = null;
    this.graph?.dispose();
    this.graph = null;
    const was = this.playing;
    this.playing = false;
    if (notify && was) this.onEnded?.();
  }

  private previewNode: AudioBufferSourceNode | null = null;

  /** Escucha un audio suelto (SFX generado o de la biblioteca), sin tocar el proyecto. */
  async preview(ch: Float32Array[], sampleRate: number) {
    await this.unlock();
    this.stopPreview();
    const b = this.ctx.createBuffer(2, Math.max(1, ch[0].length), sampleRate);
    b.copyToChannel(ch[0] as Float32Array<ArrayBuffer>, 0);
    b.copyToChannel((ch[1] ?? ch[0]) as Float32Array<ArrayBuffer>, 1);
    const n = this.ctx.createBufferSource();
    n.buffer = b;
    n.connect(this.ctx.destination);
    n.start();
    n.onended = () => {
      if (this.previewNode === n) this.previewNode = null;
    };
    this.previewNode = n;
  }

  stopPreview() {
    try {
      this.previewNode?.stop();
    } catch {
      /* ya detenido */
    }
    this.previewNode = null;
  }

  /** Posición actual de reproducción en muestras. */
  position(): number {
    if (!this.playing) return this.startPos;
    const p = this.startPos + Math.max(0, this.ctx.currentTime - this.startedAt) * this.sampleRate;
    return Math.min(p, this.endPos);
  }
}

export const engine = new AudioEngine();
setSourceAdopter((src) => engine.adopt(src));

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

/**
 * Decodifica audio o video (extrae la pista de audio) a la frecuencia del proyecto.
 * Devuelve los canales del AudioBuffer decodificado, sin copiarlos.
 */
export async function decodeFile(file: File): Promise<Float32Array[]> {
  const data = await file.arrayBuffer();
  const ctx = engine.ctx;
  const buf: AudioBuffer = await new Promise((res, rej) => {
    // Forma con callbacks: compatible con Safari antiguos.
    const p = ctx.decodeAudioData(data, res, rej);
    if (p && typeof (p as Promise<AudioBuffer>).catch === 'function') (p as Promise<AudioBuffer>).catch(rej);
  });
  const out: Float32Array[] = [];
  for (let c = 0; c < Math.min(2, buf.numberOfChannels); c++) out.push(buf.getChannelData(c));
  return out;
}
