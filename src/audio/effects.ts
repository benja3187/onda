/**
 * Efectos como nodos de Web Audio. La misma construcción sirve para escuchar y
 * para exportar (OfflineAudioContext). Los valores y rangos están en project/effects.ts.
 */
import { loadStretch } from './signalsmith';
import gateUrl from './worklets/gate.worklet.ts?worker&url';
import { Effect, dbToGain } from '../project/model';
import { compressorAutoMakeup, distortionCurve, param, reverbImpulse } from '../project/effects';

/** Un AudioParam que mueve un parámetro del efecto, con su conversión de unidades. */
export interface ParamTarget {
  param: AudioParam;
  map: (v: number) => number;
}

export interface FxUnit {
  input: AudioNode;
  output: AudioNode;
  /** AudioParams por clave de parámetro (para automatizar). */
  params: Record<string, ParamTarget[]>;
  /** Cambia un parámetro en vivo (también los que no son AudioParam, como la duración de la reverb). */
  set: (key: string, value: number) => void;
  /** Latencia que agrega el efecto (s). Se compensa en las demás pistas. */
  latency: number;
  nodes: AudioNode[];
}

const pct = (v: number) => v / 100;
/** Mezcla seco/húmedo: hasta 50 % el seco queda al 100 %. */
const dryOf = (mix: number) => Math.min(1, 2 * (1 - pct(mix)));
const wetOf = (mix: number) => Math.min(1, 2 * pct(mix));

/** Módulos de AudioWorklet ya cargados por contexto. */
const gateLoaded = new WeakMap<BaseAudioContext, Promise<void>>();
function ensureGate(ctx: BaseAudioContext) {
  let p = gateLoaded.get(ctx);
  if (!p) {
    p = ctx.audioWorklet.addModule(gateUrl);
    gateLoaded.set(ctx, p);
  }
  return p;
}

function biquad(ctx: BaseAudioContext, type: BiquadFilterType, freq: number, q = 0.707, gain = 0) {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  f.gain.value = gain;
  return f;
}

/** Cadena de filtros EQ: [tipo, frecuencia, clave del parámetro]. */
function eqChain(ctx: BaseAudioContext, e: Effect, bands: [BiquadFilterType, number, string][]): FxUnit {
  const ramp = (p: AudioParam, v: number) => p.setTargetAtTime(v, ctx.currentTime, 0.015);
  const nodes = bands.map(([type, f, key]) => biquad(ctx, type, f, type === 'peaking' ? 1 : 0.707, param(e, key)));
  for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]);
  const params: Record<string, ParamTarget[]> = {};
  bands.forEach(([, , key], i) => (params[key] = [{ param: nodes[i].gain, map: (v) => v }]));
  return {
    input: nodes[0],
    output: nodes[nodes.length - 1],
    params,
    set: (key, v) => params[key]?.forEach((t) => ramp(t.param, t.map(v))),
    latency: 0,
    nodes,
  };
}

/** Estructura seco/húmedo: input → seco → out; input → (proceso) → húmedo → out. */
function wetDry(ctx: BaseAudioContext, mix: number) {
  const input = ctx.createGain();
  const output = ctx.createGain();
  const dry = ctx.createGain();
  const wet = ctx.createGain();
  dry.gain.value = dryOf(mix);
  wet.gain.value = wetOf(mix);
  input.connect(dry).connect(output);
  wet.connect(output);
  const mixTargets: ParamTarget[] = [
    { param: dry.gain, map: dryOf },
    { param: wet.gain, map: wetOf },
  ];
  return { input, output, dry, wet, mixTargets, nodes: [input, output, dry, wet] as AudioNode[] };
}

export async function buildEffect(ctx: BaseAudioContext, e: Effect): Promise<FxUnit> {
  const sr = ctx.sampleRate;
  const ramp = (p: AudioParam, v: number) => p.setTargetAtTime(v, ctx.currentTime, 0.015);
  switch (e.type) {
    case 'eq3':
      return eqChain(ctx, e, [
        ['lowshelf', 200, 'low'],
        ['peaking', 1000, 'mid'],
        ['highshelf', 5000, 'high'],
      ]);
    case 'eq5':
      return eqChain(ctx, e, [
        ['lowshelf', 80, 'b80'],
        ['peaking', 250, 'b250'],
        ['peaking', 1000, 'b1k'],
        ['peaking', 4000, 'b4k'],
        ['highshelf', 10000, 'b10k'],
      ]);
    case 'lowpass':
    case 'highpass': {
      const f = biquad(ctx, e.type, param(e, 'freq'), param(e, 'q'));
      const params = { freq: [{ param: f.frequency, map: (v: number) => v }], q: [{ param: f.Q, map: (v: number) => v }] };
      return { input: f, output: f, params, set: (k, v) => params[k as 'freq']?.forEach((t) => ramp(t.param, v)), latency: 0, nodes: [f] };
    }
    case 'comp': {
      const c = ctx.createDynamicsCompressor();
      const out = ctx.createGain();
      c.connect(out);
      const vals = { ...e.params };
      const apply = () => {
        const t = ctx.currentTime;
        c.threshold.setValueAtTime(param({ ...e, params: vals }, 'threshold'), t);
        c.ratio.setValueAtTime(param({ ...e, params: vals }, 'ratio'), t);
        c.knee.setValueAtTime(param({ ...e, params: vals }, 'knee'), t);
        c.attack.setValueAtTime(param({ ...e, params: vals }, 'attack') / 1000, t);
        c.release.setValueAtTime(param({ ...e, params: vals }, 'release') / 1000, t);
        // Compensar la ganancia automática del nodo y aplicar la del usuario
        const auto = compressorAutoMakeup(param({ ...e, params: vals }, 'threshold'), param({ ...e, params: vals }, 'ratio'));
        out.gain.setValueAtTime(dbToGain(param({ ...e, params: vals }, 'makeup')) / auto, t);
      };
      apply();
      return {
        input: c,
        output: out,
        params: {
          threshold: [{ param: c.threshold, map: (v) => v }],
          ratio: [{ param: c.ratio, map: (v) => v }],
          makeup: [{ param: out.gain, map: (v) => dbToGain(v) / compressorAutoMakeup(vals.threshold ?? -18, vals.ratio ?? 4) }],
        },
        set: (k, v) => {
          vals[k] = v;
          apply();
        },
        latency: 0,
        nodes: [c, out],
      };
    }
    case 'reverb': {
      const w = wetDry(ctx, param(e, 'mix'));
      const conv = ctx.createConvolver();
      const tone = biquad(ctx, 'lowpass', param(e, 'tone'));
      const vals = { decay: param(e, 'decay'), predelay: param(e, 'predelay') };
      const makeIR = () => {
        const [l, r] = reverbImpulse(sr, vals.decay, vals.predelay);
        const b = ctx.createBuffer(2, l.length, sr);
        b.copyToChannel(l, 0);
        b.copyToChannel(r, 1);
        conv.buffer = b;
      };
      makeIR();
      w.input.connect(conv).connect(tone).connect(w.wet);
      const params = { mix: w.mixTargets, tone: [{ param: tone.frequency, map: (v: number) => v }] };
      return {
        input: w.input,
        output: w.output,
        params,
        set: (k, v) => {
          if (k === 'decay' || k === 'predelay') {
            vals[k] = v;
            makeIR();
          } else params[k as 'mix']?.forEach((t) => ramp(t.param, t.map(v)));
        },
        latency: 0,
        nodes: [...w.nodes, conv, tone],
      };
    }
    case 'delay': {
      const w = wetDry(ctx, param(e, 'mix'));
      const d = ctx.createDelay(2.1);
      d.delayTime.value = param(e, 'time') / 1000;
      const tone = biquad(ctx, 'lowpass', param(e, 'tone'));
      const fb = ctx.createGain();
      fb.gain.value = pct(param(e, 'feedback'));
      w.input.connect(d);
      d.connect(w.wet);
      d.connect(tone).connect(fb).connect(d);
      const params = {
        mix: w.mixTargets,
        time: [{ param: d.delayTime, map: (v: number) => v / 1000 }],
        feedback: [{ param: fb.gain, map: pct }],
        tone: [{ param: tone.frequency, map: (v: number) => v }],
      };
      return {
        input: w.input,
        output: w.output,
        params,
        set: (k, v) => params[k as 'mix']?.forEach((t) => ramp(t.param, t.map(v))),
        latency: 0,
        nodes: [...w.nodes, d, tone, fb],
      };
    }
    case 'dist': {
      const w = wetDry(ctx, param(e, 'mix'));
      const shaper = ctx.createWaveShaper();
      shaper.curve = distortionCurve(param(e, 'drive'));
      shaper.oversample = '4x';
      const tone = biquad(ctx, 'lowpass', param(e, 'tone'));
      const out = ctx.createGain();
      out.gain.value = dbToGain(param(e, 'output'));
      w.input.connect(shaper).connect(tone).connect(w.wet);
      w.output.connect(out);
      const params = {
        mix: w.mixTargets,
        tone: [{ param: tone.frequency, map: (v: number) => v }],
        output: [{ param: out.gain, map: dbToGain }],
      };
      return {
        input: w.input,
        output: out,
        params,
        set: (k, v) => {
          if (k === 'drive') shaper.curve = distortionCurve(v);
          else params[k as 'mix']?.forEach((t) => ramp(t.param, t.map(v)));
        },
        latency: 0,
        nodes: [...w.nodes, shaper, tone, out],
      };
    }
    case 'gate': {
      await ensureGate(ctx);
      const node = new AudioWorkletNode(ctx, 'onda-gate', { outputChannelCount: [2] });
      const send = () =>
        node.port.postMessage({
          threshold: param(e, 'threshold'),
          attack: param(e, 'attack'),
          release: param(e, 'release'),
          range: param(e, 'range'),
        });
      send();
      return {
        input: node,
        output: node,
        params: {},
        set: (k, v) => node.port.postMessage({ [k]: v }),
        latency: 0,
        nodes: [node],
      };
    }
    case 'pitch': {
      const SignalsmithStretch = await loadStretch();
      const node = await SignalsmithStretch(ctx, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
      const vals = { semitones: param(e, 'semitones'), formant: param(e, 'formant') };
      const apply = (output?: number) =>
        node.schedule({
          ...(output != null ? { output } : {}),
          active: true,
          semitones: vals.semitones,
          formantCompensation: vals.formant >= 0.5,
        });
      apply(0);
      node.start(0);
      const latency = Number(await node.latency()) || 0;
      return {
        input: node,
        output: node,
        params: {},
        set: (k, v) => {
          vals[k as 'semitones'] = v;
          apply();
        },
        latency,
        nodes: [node],
      };
    }
  }
  // Tipo desconocido (proyecto de una versión futura): pasa el audio tal cual
  const g = ctx.createGain();
  return { input: g, output: g, params: {}, set: () => {}, latency: 0, nodes: [g] };
}
