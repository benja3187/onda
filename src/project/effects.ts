/**
 * Catálogo de efectos: parámetros (con rangos), valores por defecto y presets.
 * Es PURO: el sonido lo arma audio/effects.ts con nodos de Web Audio.
 */
import { newId } from '../audio/timeline';
import { Effect } from './model';

export type EffectType =
  | 'eq3'
  | 'eq5'
  | 'comp'
  | 'reverb'
  | 'delay'
  | 'lowpass'
  | 'highpass'
  | 'dist'
  | 'gate'
  | 'pitch';

export interface ParamDef {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  def: number;
  unit: string;
  /** Escala logarítmica (frecuencias): el deslizador y la automatización van en log. */
  log?: boolean;
  /** Se puede automatizar (es un AudioParam o se puede programar en el tiempo). */
  auto?: boolean;
}

export interface EffectDef {
  name: string;
  params: ParamDef[];
  presets: Record<string, Record<string, number>>;
}

const dbBand = (key: string, label: string): ParamDef => ({ key, label, min: -15, max: 15, step: 0.5, def: 0, unit: 'dB', auto: true });
const mix = (def: number): ParamDef => ({ key: 'mix', label: 'Mezcla', min: 0, max: 100, step: 1, def, unit: '%', auto: true });
const freq = (key: string, label: string, def: number, min = 20, max = 20000): ParamDef => ({
  key,
  label,
  min,
  max,
  step: 1,
  def,
  unit: 'Hz',
  log: true,
  auto: true,
});

export const EFFECTS: Record<EffectType, EffectDef> = {
  eq3: {
    name: 'EQ 3 bandas',
    params: [dbBand('low', 'Graves 200 Hz'), dbBand('mid', 'Medios 1 kHz'), dbBand('high', 'Agudos 5 kHz')],
    presets: {
      Plano: { low: 0, mid: 0, high: 0 },
      'Voz clara': { low: -3, mid: 2, high: 3 },
      'Más graves': { low: 6, mid: 0, high: -1 },
      Radio: { low: -12, mid: 4, high: -8 },
    },
  },
  eq5: {
    name: 'EQ 5 bandas',
    params: [
      dbBand('b80', '80 Hz'),
      dbBand('b250', '250 Hz'),
      dbBand('b1k', '1 kHz'),
      dbBand('b4k', '4 kHz'),
      dbBand('b10k', '10 kHz'),
    ],
    presets: {
      Plano: { b80: 0, b250: 0, b1k: 0, b4k: 0, b10k: 0 },
      Brillo: { b80: 0, b250: -1, b1k: 0, b4k: 3, b10k: 5 },
      Cálido: { b80: 3, b250: 2, b1k: 0, b4k: -2, b10k: -3 },
      'Quitar barro': { b80: 0, b250: -5, b1k: 0, b4k: 1, b10k: 0 },
    },
  },
  comp: {
    name: 'Compresor',
    params: [
      { key: 'threshold', label: 'Umbral', min: -60, max: 0, step: 0.5, def: -18, unit: 'dB', auto: true },
      { key: 'ratio', label: 'Proporción', min: 1, max: 20, step: 0.1, def: 4, unit: ':1', auto: true },
      { key: 'attack', label: 'Ataque', min: 0.5, max: 200, step: 0.5, def: 10, unit: 'ms' },
      { key: 'release', label: 'Relajación', min: 10, max: 1000, step: 5, def: 200, unit: 'ms' },
      { key: 'knee', label: 'Rodilla', min: 0, max: 40, step: 1, def: 6, unit: 'dB' },
      { key: 'makeup', label: 'Ganancia', min: 0, max: 24, step: 0.5, def: 0, unit: 'dB', auto: true },
    ],
    presets: {
      Voz: { threshold: -20, ratio: 3, attack: 5, release: 150, knee: 6, makeup: 4 },
      Suave: { threshold: -14, ratio: 2, attack: 20, release: 250, knee: 12, makeup: 2 },
      Fuerte: { threshold: -28, ratio: 8, attack: 2, release: 100, knee: 3, makeup: 8 },
    },
  },
  reverb: {
    name: 'Reverb',
    params: [
      { key: 'decay', label: 'Duración', min: 0.2, max: 8, step: 0.1, def: 1.8, unit: 's' },
      { key: 'predelay', label: 'Pre-delay', min: 0, max: 200, step: 1, def: 20, unit: 'ms' },
      freq('tone', 'Tono', 8000, 1000, 16000),
      mix(25),
    ],
    presets: {
      'Sala pequeña': { decay: 0.6, predelay: 8, tone: 9000, mix: 22 },
      Sala: { decay: 1.8, predelay: 20, tone: 8000, mix: 25 },
      Catedral: { decay: 5.5, predelay: 45, tone: 6000, mix: 35 },
      Placa: { decay: 1.2, predelay: 0, tone: 12000, mix: 30 },
    },
  },
  delay: {
    name: 'Delay (eco)',
    params: [
      { key: 'time', label: 'Tiempo', min: 1, max: 2000, step: 1, def: 300, unit: 'ms', auto: true },
      { key: 'feedback', label: 'Repeticiones', min: 0, max: 95, step: 1, def: 35, unit: '%', auto: true },
      freq('tone', 'Tono', 6000, 500, 16000),
      mix(25),
    ],
    presets: {
      'Eco corto': { time: 90, feedback: 10, tone: 8000, mix: 25 },
      Eco: { time: 350, feedback: 35, tone: 6000, mix: 25 },
      Largo: { time: 700, feedback: 50, tone: 4000, mix: 30 },
    },
  },
  lowpass: {
    name: 'Filtro pasa bajos',
    params: [freq('freq', 'Corte', 2000), { key: 'q', label: 'Resonancia', min: 0.1, max: 20, step: 0.1, def: 0.7, unit: '', auto: true }],
    presets: {
      Apagado: { freq: 20000, q: 0.7 },
      'Bajo el agua': { freq: 500, q: 1 },
      Teléfono: { freq: 3400, q: 0.7 },
    },
  },
  highpass: {
    name: 'Filtro pasa altos',
    params: [freq('freq', 'Corte', 120), { key: 'q', label: 'Resonancia', min: 0.1, max: 20, step: 0.1, def: 0.7, unit: '', auto: true }],
    presets: {
      'Quitar retumbe': { freq: 80, q: 0.7 },
      'Voz limpia': { freq: 120, q: 0.7 },
      Radio: { freq: 400, q: 0.9 },
    },
  },
  dist: {
    name: 'Distorsión',
    params: [
      { key: 'drive', label: 'Intensidad', min: 0, max: 100, step: 1, def: 30, unit: '%' },
      freq('tone', 'Tono', 4000, 500, 16000),
      mix(100),
      { key: 'output', label: 'Salida', min: -24, max: 6, step: 0.5, def: -6, unit: 'dB', auto: true },
    ],
    presets: {
      Suave: { drive: 20, tone: 6000, mix: 60, output: -3 },
      Saturada: { drive: 55, tone: 4000, mix: 100, output: -8 },
      Rota: { drive: 95, tone: 2500, mix: 100, output: -14 },
    },
  },
  gate: {
    name: 'Puerta de ruido',
    params: [
      { key: 'threshold', label: 'Umbral', min: -80, max: 0, step: 0.5, def: -45, unit: 'dB' },
      { key: 'attack', label: 'Ataque', min: 0.1, max: 50, step: 0.1, def: 2, unit: 'ms' },
      { key: 'release', label: 'Relajación', min: 5, max: 1000, step: 5, def: 120, unit: 'ms' },
      { key: 'range', label: 'Reducción', min: -80, max: 0, step: 1, def: -80, unit: 'dB' },
    ],
    presets: {
      Voz: { threshold: -45, attack: 2, release: 120, range: -80 },
      Suave: { threshold: -50, attack: 5, release: 250, range: -15 },
      Estricta: { threshold: -35, attack: 1, release: 60, range: -80 },
    },
  },
  pitch: {
    name: 'Tono (pitch)',
    params: [
      { key: 'semitones', label: 'Semitonos', min: -12, max: 12, step: 0.5, def: 0, unit: 'st' },
      { key: 'formant', label: 'Conservar timbre', min: 0, max: 1, step: 1, def: 1, unit: '' },
    ],
    presets: {
      Grave: { semitones: -4, formant: 1 },
      Agudo: { semitones: 4, formant: 1 },
      Ardilla: { semitones: 9, formant: 0 },
      Monstruo: { semitones: -9, formant: 0 },
    },
  },
};

export const EFFECT_TYPES = Object.keys(EFFECTS) as EffectType[];

export const paramDef = (type: string, key: string): ParamDef | undefined =>
  EFFECTS[type as EffectType]?.params.find((p) => p.key === key);

/** Efecto nuevo con valores por defecto (o los de un preset). */
export function newEffect(type: EffectType, preset?: string): Effect {
  const def = EFFECTS[type];
  const params: Record<string, number> = {};
  for (const p of def.params) params[p.key] = p.def;
  Object.assign(params, preset ? def.presets[preset] : {});
  return { id: newId('fx'), type, params, bypass: false };
}

/** Valor de un parámetro, acotado a su rango (por si viene de una versión vieja o mal guardado). */
export function param(e: Effect, key: string): number {
  const d = paramDef(e.type, key);
  const v = e.params[key] ?? d?.def ?? 0;
  return d ? Math.max(d.min, Math.min(d.max, v)) : v;
}

/** Preset que coincide con los valores actuales, o null ("Personalizado"). */
export function matchingPreset(e: Effect): string | null {
  const def = EFFECTS[e.type as EffectType];
  if (!def) return null;
  for (const [name, values] of Object.entries(def.presets)) {
    if (Object.entries(values).every(([k, v]) => Math.abs(param(e, k) - v) < 1e-9)) return name;
  }
  return null;
}

/* ---------- DSP puro (para tests y para los nodos) ---------- */

/**
 * El DynamicsCompressorNode de Web Audio SUBE el volumen automáticamente
 * ("makeup gain" = (1 / ganancia a 0 dBFS)^0,6, según la especificación).
 * Devuelve ese factor para poder compensarlo (aprox. de rodilla dura).
 */
export function compressorAutoMakeup(thresholdDb: number, ratio: number): number {
  const outDbAtFull = thresholdDb + (0 - thresholdDb) / Math.max(1, ratio);
  const fullRangeGain = Math.pow(10, outDbAtFull / 20);
  return Math.pow(1 / fullRangeGain, 0.6);
}

/** Curva de distorsión suave (tanh) para un WaveShaperNode. drive 0..100. */
export function distortionCurve(drive: number, n = 2048): Float32Array<ArrayBuffer> {
  const k = 1 + (drive / 100) * 49; // 1..50
  const norm = Math.tanh(k);
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.tanh(k * x) / norm;
  }
  return c;
}

/**
 * Respuesta al impulso para la reverb: ruido estéreo con caída exponencial
 * (−60 dB al final de `decay`), con pre-delay y un generador determinista
 * (misma reverb al escuchar y al exportar).
 */
export function reverbImpulse(sampleRate: number, decay: number, predelayMs: number, seed = 1): Float32Array<ArrayBuffer>[] {
  const pre = Math.round((predelayMs / 1000) * sampleRate);
  const len = pre + Math.max(1, Math.round(decay * sampleRate));
  const out = [new Float32Array(len), new Float32Array(len)];
  let s = seed >>> 0 || 1;
  const rnd = () => {
    // xorshift32
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) / 4294967296) * 2 - 1;
  };
  const tau = decay / 6.91; // e^(-t/tau) = -60 dB en t = decay
  for (let i = 0; i < len - pre; i++) {
    const env = Math.exp(-i / sampleRate / tau);
    out[0][pre + i] = rnd() * env;
    out[1][pre + i] = rnd() * env;
  }
  return out;
}

/**
 * Puerta de ruido (envolvente por muestra). Se usa dentro del AudioWorklet y en los tests.
 * Abre cuando el nivel supera el umbral y cierra con `release`; cerrada atenúa `range` dB.
 */
export class GateDSP {
  private env = 0;
  private gain = 0;
  constructor(private sampleRate: number) {}

  process(inputs: Float32Array[], outputs: Float32Array[], p: { threshold: number; attack: number; release: number; range: number }) {
    const n = inputs[0]?.length ?? 0;
    const thr = Math.pow(10, p.threshold / 20);
    const floor = Math.pow(10, p.range / 20);
    const att = 1 - Math.exp(-1 / ((p.attack / 1000) * this.sampleRate));
    const rel = 1 - Math.exp(-1 / ((p.release / 1000) * this.sampleRate));
    const envRel = 1 - Math.exp(-1 / (0.01 * this.sampleRate)); // detector: 10 ms
    for (let i = 0; i < n; i++) {
      let peak = 0;
      for (const ch of inputs) peak = Math.max(peak, Math.abs(ch[i]));
      this.env = peak > this.env ? peak : this.env + (peak - this.env) * envRel;
      const target = this.env >= thr ? 1 : floor;
      this.gain += (target - this.gain) * (target > this.gain ? att : rel);
      for (let c = 0; c < outputs.length; c++) outputs[c][i] = (inputs[c] ?? inputs[0])[i] * this.gain;
    }
  }
}
