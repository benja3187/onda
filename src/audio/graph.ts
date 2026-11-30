/**
 * Grafo de audio del proyecto. La MISMA función sirve para escuchar
 * (AudioContext) y para exportar (OfflineAudioContext): lo que suena es
 * exactamente lo que se exporta.
 *
 *   clip → ganancia/fades del clip ┐
 *   clip → ganancia/fades del clip ┼→ entrada pista → [efectos] → volumen → paneo ┐
 *                                                                                ├→ maestro → limitador → salida
 *   …otras pistas…                                                               ┘
 */
import { Project, Track, audibleTracks, dbToGain } from '../project/model';
import { curveValues, fadeSegments, fadeShape, scheduleTrack } from '../project/schedule';

export interface TrackNodes {
  input: GainNode;
  volume: GainNode;
  pan: StereoPannerNode;
  meter?: AnalyserNode;
}

export interface Graph {
  tracks: Map<string, TrackNodes>;
  master: GainNode;
  limiter: DynamicsCompressorNode;
  limiterOut: GainNode;
  meter?: AnalyserNode;
  players: AudioBufferSourceNode[];
  /** Detiene y desconecta todo. */
  dispose: () => void;
}

const LIM_THRESHOLD = -1;
const LIM_RATIO = 20;

/**
 * El DynamicsCompressorNode de Web Audio SUBE el volumen automáticamente
 * ("makeup gain" = (1 / ganancia a 0 dBFS)^0,6, según la especificación).
 * Para un limitador eso no sirve: se compensa con una ganancia inversa a la salida.
 */
export function limiterMakeup(on: boolean): number {
  if (!on) return 1;
  const outDbAtFull = LIM_THRESHOLD + (0 - LIM_THRESHOLD) / LIM_RATIO; // knee 0
  const fullRangeGain = Math.pow(10, outDbAtFull / 20);
  return Math.pow(1 / fullRangeGain, 0.6);
}

/** Limitador final: evita que la suma de pistas sature. Apagado = sin compresión. */
export function setLimiter(l: DynamicsCompressorNode, out: GainNode, on: boolean) {
  const t = l.context.currentTime;
  l.threshold.setValueAtTime(on ? LIM_THRESHOLD : 0, t);
  l.knee.setValueAtTime(0, t);
  l.ratio.setValueAtTime(on ? LIM_RATIO : 1, t);
  l.attack.setValueAtTime(0.002, t);
  l.release.setValueAtTime(0.1, t);
  out.gain.setValueAtTime(1 / limiterMakeup(on), t);
}

function makeMeter(ctx: BaseAudioContext) {
  const m = ctx.createAnalyser();
  m.fftSize = 1024;
  return m;
}

/** Ganancia efectiva de una pista (0 si está muda o hay solo en otra). */
const trackLevel = (t: Track, audible: Set<string>) => (audible.has(t.id) ? dbToGain(t.gain) : 0);

/**
 * Arma el grafo y programa los clips en [from, to) empezando en `when` (segundos del contexto).
 * `getBuffer` entrega el AudioBuffer de cada source.
 */
export function buildGraph(
  ctx: BaseAudioContext,
  project: Project,
  from: number,
  to: number,
  when: number,
  getBuffer: (sourceId: string) => AudioBuffer | undefined,
  opts: { meters?: boolean } = {},
): Graph {
  const sr = project.sampleRate;
  const master = ctx.createGain();
  master.gain.value = dbToGain(project.master.gain);
  const limiter = ctx.createDynamicsCompressor();
  const limiterOut = ctx.createGain();
  setLimiter(limiter, limiterOut, project.master.limiter);
  master.connect(limiter).connect(limiterOut).connect(ctx.destination);
  const meter = opts.meters ? makeMeter(ctx) : undefined;
  if (meter) limiterOut.connect(meter);

  const audible = new Set(audibleTracks(project).map((t) => t.id));
  const tracks = new Map<string, TrackNodes>();
  const players: AudioBufferSourceNode[] = [];
  const disposables: AudioNode[] = [master, limiter, limiterOut];
  if (meter) disposables.push(meter);

  for (const t of project.tracks) {
    const input = ctx.createGain();
    const volume = ctx.createGain();
    volume.gain.value = trackLevel(t, audible);
    const pan = ctx.createStereoPanner();
    pan.pan.value = t.pan;
    // (Bloque B: aquí se insertan los efectos de la pista entre input y volume)
    input.connect(volume).connect(pan).connect(master);
    const tm = opts.meters ? makeMeter(ctx) : undefined;
    if (tm) pan.connect(tm);
    tracks.set(t.id, { input, volume, pan, meter: tm });
    disposables.push(input, volume, pan);
    if (tm) disposables.push(tm);

    // No vale la pena programar clips de pistas que no suenan al exportar
    if (!opts.meters && !audible.has(t.id)) continue;

    for (const play of scheduleTrack(t, from, to)) {
      const buf = getBuffer(play.clip.sourceId);
      if (!buf) continue;
      const node = ctx.createBufferSource();
      node.buffer = buf;
      const g = ctx.createGain();
      const start = when + play.when / sr;
      const base = dbToGain(play.clip.gain);
      const { initial, segments } = fadeSegments(play.clip, play.startInClip);
      g.gain.setValueAtTime(base * fadeShape(play.clip.fadeCurve, initial), 0);
      let lastEnd = 0;
      for (const seg of segments) {
        // Los tramos no pueden superponerse en Web Audio: se separan por al menos una muestra.
        const at = Math.max(start + seg.at / sr, lastEnd + 1 / sr);
        const dur = Math.max(1 / sr, seg.length / sr);
        g.gain.setValueCurveAtTime(curveValues(seg, play.clip.fadeCurve, base), at, dur);
        lastEnd = at + dur;
      }
      node.connect(g).connect(input);
      node.start(start, play.offset / sr, play.duration / sr);
      players.push(node);
      disposables.push(g);
    }
  }

  return {
    tracks,
    master,
    limiter,
    limiterOut,
    meter,
    players,
    dispose: () => {
      for (const p of players) {
        try {
          p.stop();
        } catch {
          /* ya detenido */
        }
        p.disconnect();
      }
      for (const n of disposables) n.disconnect();
    },
  };
}

/** Aplica volumen, paneo, mute/solo y maestro en vivo (sin reiniciar la reproducción). */
export function updateMix(g: Graph, project: Project) {
  const now = g.master.context.currentTime;
  const audible = new Set(audibleTracks(project).map((t) => t.id));
  for (const t of project.tracks) {
    const n = g.tracks.get(t.id);
    if (!n) continue;
    n.volume.gain.setTargetAtTime(trackLevel(t, audible), now, 0.015);
    n.pan.pan.setTargetAtTime(t.pan, now, 0.015);
  }
  g.master.gain.setTargetAtTime(dbToGain(project.master.gain), now, 0.015);
  setLimiter(g.limiter, g.limiterOut, project.master.limiter);
}

/** Pico (0..1) de lo que pasa por un medidor ahora. */
export function readPeak(m: AnalyserNode, buf: Float32Array<ArrayBuffer>): number {
  m.getFloatTimeDomainData(buf);
  let p = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = Math.abs(buf[i]);
    if (v > p) p = v;
  }
  return p;
}

/** Renderiza la mezcla de [from, to) a 2 canales (para exportar). */
export async function renderMix(
  project: Project,
  from: number,
  to: number,
  getBuffer: (sourceId: string) => AudioBuffer | undefined,
): Promise<Float32Array[]> {
  const sr = project.sampleRate;
  const len = Math.max(1, to - from);
  const OAC: typeof OfflineAudioContext = window.OfflineAudioContext || (window as any).webkitOfflineAudioContext;
  const off = new OAC(2, len, sr);
  buildGraph(off, project, from, to, 0, getBuffer);
  const rendered: AudioBuffer = await new Promise((res, rej) => {
    off.oncomplete = (e) => res(e.renderedBuffer);
    const p = off.startRendering();
    if (p && typeof p.catch === 'function') p.catch(rej);
  });
  // Copia propia: así se puede transferir al worker sin tocar el AudioBuffer.
  return [rendered.getChannelData(0).slice(), rendered.getChannelData(1).slice()];
}
