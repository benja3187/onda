/**
 * Grafo de audio del proyecto. La MISMA función sirve para escuchar
 * (AudioContext) y para exportar (OfflineAudioContext): lo que suena es
 * exactamente lo que se exporta.
 *
 *   clip → ganancia/fades ┐
 *   clip → ganancia/fades ┼→ entrada → efectos → autom. volumen → volumen → paneo → compensación ┐
 *                                                                                              ├→ maestro → limitador → salida
 *   …otras pistas…                                                                             ┘
 *
 * Compensación: algunos efectos (tono) tienen latencia; las demás pistas se
 * retrasan lo mismo para que todo siga sincronizado.
 */
import { Project, Track, audibleTracks, dbToGain } from '../project/model';
import { compressorAutoMakeup } from '../project/effects';
import { AutoLane, activeLanes, autoEvents, targetInfo } from '../project/automation';
import { curveValues, fadeSegments, fadeShape, scheduleTrack } from '../project/schedule';
import { FxUnit, ParamTarget, buildEffect } from './effects';

export interface TrackNodes {
  input: GainNode;
  autoGain: GainNode;
  volume: GainNode;
  pan: StereoPannerNode;
  comp: DelayNode;
  meter?: AnalyserNode;
  /** Efectos activos de la pista, por id. */
  fx: Map<string, FxUnit>;
  /** Claves automatizadas ("pan", "fx:<id>:<param>"): la mezcla en vivo no las toca. */
  automated: Set<string>;
}

export interface Graph {
  tracks: Map<string, TrackNodes>;
  master: GainNode;
  limiter: DynamicsCompressorNode;
  limiterOut: GainNode;
  meter?: AnalyserNode;
  players: AudioBufferSourceNode[];
  /** Latencia total del grafo (s): lo que se oye va retrasado esto. */
  latency: number;
  /** Detiene y desconecta todo. */
  dispose: () => void;
}

const LIM_THRESHOLD = -1;
const LIM_RATIO = 20;

/** Ganancia automática del compresor que hay que compensar en el limitador (ver compressorAutoMakeup). */
export const limiterMakeup = (on: boolean) => (on ? compressorAutoMakeup(LIM_THRESHOLD, LIM_RATIO) : 1);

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

/** Programa una curva de automatización en uno o varios AudioParams. */
function scheduleLane(
  targets: ParamTarget[],
  lane: AutoLane,
  def: number,
  log: boolean,
  from: number,
  to: number,
  when: number,
  sr: number,
) {
  const ev = autoEvents(lane.points, from, to, def);
  for (const { param, map } of targets) {
    param.cancelScheduledValues(0);
    for (const e of ev) {
      const t = when + e.at / sr;
      const v = map(e.value);
      if (!e.ramp) param.setValueAtTime(v, t);
      else if (log && v > 0) param.exponentialRampToValueAtTime(v, t);
      else param.linearRampToValueAtTime(v, t);
    }
  }
}

/** Arma los efectos de las pistas (algunos son asíncronos: worklets). */
async function buildChains(ctx: BaseAudioContext, project: Project, all: boolean) {
  const audible = new Set(audibleTracks(project).map((t) => t.id));
  const chains = new Map<string, { units: Map<string, FxUnit>; latency: number }>();
  for (const t of project.tracks) {
    const units = new Map<string, FxUnit>();
    let latency = 0;
    // Pistas que no suenan al exportar no necesitan efectos
    if (all || audible.has(t.id)) {
      for (const e of t.effects) {
        if (e.bypass) continue;
        const u = await buildEffect(ctx, e);
        units.set(e.id, u);
        latency += u.latency;
      }
    }
    chains.set(t.id, { units, latency });
  }
  return chains;
}

/**
 * Arma el grafo y programa los clips en [from, to) empezando en `when` (segundos del contexto).
 * `getBuffer` entrega el AudioBuffer de cada source.
 */
export async function buildGraph(
  ctx: BaseAudioContext,
  project: Project,
  from: number,
  to: number,
  when: number,
  getBuffer: (sourceId: string) => AudioBuffer | undefined,
  opts: { meters?: boolean } = {},
): Promise<Graph> {
  const sr = project.sampleRate;
  const audible = new Set(audibleTracks(project).map((t) => t.id));
  const chains = await buildChains(ctx, project, !!opts.meters);
  const maxLatency = Math.max(0, ...[...chains.values()].map((c) => c.latency));

  const master = ctx.createGain();
  master.gain.value = dbToGain(project.master.gain);
  const limiter = ctx.createDynamicsCompressor();
  const limiterOut = ctx.createGain();
  setLimiter(limiter, limiterOut, project.master.limiter);
  master.connect(limiter).connect(limiterOut).connect(ctx.destination);
  const meter = opts.meters ? makeMeter(ctx) : undefined;
  if (meter) limiterOut.connect(meter);

  const tracks = new Map<string, TrackNodes>();
  const players: AudioBufferSourceNode[] = [];
  const disposables: AudioNode[] = [master, limiter, limiterOut];
  if (meter) disposables.push(meter);

  for (const t of project.tracks) {
    const { units, latency } = chains.get(t.id)!;
    const input = ctx.createGain();
    const autoGain = ctx.createGain();
    const volume = ctx.createGain();
    volume.gain.value = trackLevel(t, audible);
    const pan = ctx.createStereoPanner();
    pan.pan.value = t.pan;
    const comp = ctx.createDelay(Math.max(1, maxLatency + 0.1));
    comp.delayTime.value = maxLatency - latency;

    let node: AudioNode = input;
    for (const u of units.values()) {
      node.connect(u.input);
      node = u.output;
      disposables.push(...u.nodes);
    }
    node.connect(autoGain).connect(volume).connect(pan).connect(comp).connect(master);
    const tm = opts.meters ? makeMeter(ctx) : undefined;
    if (tm) comp.connect(tm);
    disposables.push(input, autoGain, volume, pan, comp);
    if (tm) disposables.push(tm);

    // Automatización (programada desde `when`, igual que los clips)
    const automated = new Set<string>();
    for (const lane of activeLanes(t)) {
      const info = targetInfo(t, lane.target)!;
      const target = lane.target;
      if (target.kind === 'volume') {
        scheduleLane([{ param: autoGain.gain, map: dbToGain }], lane, 0, false, from, to, when, sr);
      } else if (target.kind === 'pan') {
        scheduleLane([{ param: pan.pan, map: (v) => v }], lane, t.pan, false, from, to, when, sr);
        automated.add('pan');
      } else {
        const targets = units.get(target.effectId)?.params[target.param];
        if (!targets) continue;
        scheduleLane(targets, lane, info.def, info.log, from, to, when, sr);
        automated.add(`fx:${target.effectId}:${target.param}`);
      }
    }
    tracks.set(t.id, { input, autoGain, volume, pan, comp, meter: tm, fx: units, automated });

    // No vale la pena programar clips de pistas que no suenan al exportar
    if (!opts.meters && !audible.has(t.id)) continue;

    for (const play of scheduleTrack(t, from, to)) {
      const buf = getBuffer(play.clip.sourceId);
      if (!buf) continue;
      const src = ctx.createBufferSource();
      src.buffer = buf;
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
      src.connect(g).connect(input);
      src.start(start, play.offset / sr, play.duration / sr);
      players.push(src);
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
    latency: maxLatency,
    dispose: () => {
      for (const p of players) {
        try {
          p.stop();
        } catch {
          /* ya detenido */
        }
        p.disconnect();
      }
      for (const n of disposables) {
        try {
          n.disconnect();
        } catch {
          /* ya desconectado */
        }
      }
    },
  };
}

/** Firma de lo que obliga a rearmar el grafo: efectos (orden, tipo, bypass) y automatización. */
export function structureKey(p: Project): string {
  return p.tracks
    .map((t) =>
      [t.id, t.effects.map((e) => `${e.id}:${e.type}:${e.bypass ? 0 : 1}`).join(','), JSON.stringify(t.automation ?? [])].join(
        '|',
      ),
    )
    .join('#');
}

/** Aplica volumen, paneo, mute/solo, maestro y parámetros de efectos en vivo (sin reiniciar). */
export function updateMix(g: Graph, project: Project) {
  const now = g.master.context.currentTime;
  const audible = new Set(audibleTracks(project).map((t) => t.id));
  for (const t of project.tracks) {
    const n = g.tracks.get(t.id);
    if (!n) continue;
    n.volume.gain.setTargetAtTime(trackLevel(t, audible), now, 0.015);
    if (!n.automated.has('pan')) n.pan.pan.setTargetAtTime(t.pan, now, 0.015);
    for (const e of t.effects) {
      const u = n.fx.get(e.id);
      if (!u) continue;
      for (const [k, v] of Object.entries(e.params)) {
        if (!n.automated.has(`fx:${e.id}:${k}`)) u.set(k, v);
      }
    }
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

/** Cola que se deja sonar al exportar hasta el final (reverb, delay): 4 s si hay efectos con cola. */
export function tailSamples(p: Project) {
  const hasTail = p.tracks.some((t) => t.effects.some((e) => !e.bypass && (e.type === 'reverb' || e.type === 'delay')));
  return hasTail ? p.sampleRate * 4 : 0;
}

/**
 * Renderiza la mezcla de [from, to) a 2 canales (para exportar). Descarta la
 * latencia inicial del grafo y suma `tail` muestras de cola (reverb/delay).
 */
export async function renderMix(
  project: Project,
  from: number,
  to: number,
  getBuffer: (sourceId: string) => AudioBuffer | undefined,
  tail = 0,
): Promise<Float32Array[]> {
  const sr = project.sampleRate;
  const len = Math.max(1, to - from);
  const OAC: typeof OfflineAudioContext = window.OfflineAudioContext || (window as any).webkitOfflineAudioContext;
  // La latencia la informan los efectos al crearse: se mide en un contexto mínimo.
  const probe = new OAC(2, 128, sr);
  const lat = Math.ceil(Math.max(0, ...[...(await buildChains(probe, project, false)).values()].map((c) => c.latency)) * sr);
  const off = new OAC(2, len + lat + tail, sr);
  await buildGraph(off, project, from, to, 0, getBuffer);
  const rendered: AudioBuffer = await new Promise((res, rej) => {
    off.oncomplete = (e) => res(e.renderedBuffer);
    const p = off.startRendering();
    if (p && typeof p.catch === 'function') p.catch(rej);
  });
  // Copia propia sin la latencia inicial: así se puede transferir al worker sin tocar el AudioBuffer.
  return [rendered.getChannelData(0).slice(lat), rendered.getChannelData(1).slice(lat)];
}
