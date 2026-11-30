/**
 * Análisis musical PURO (sin Web Audio): BPM, grilla de beats y compases,
 * tonalidad (rueda Camelot), sonoridad integrada (LUFS, ITU-R BS.1770) y curva
 * de energía por compás. Corre en un Web Worker (analysis.worker.ts).
 *
 * Supuesto: tempo constante (pop, electrónica, reguetón…), que es lo usual en
 * lo que se mezcla para redes. Para temas con tempo libre el resultado es aproximado.
 */

export interface Analysis {
  /** Versión del algoritmo (si cambia, se recalcula). */
  v: number;
  bpm: number;
  /** Posición (muestras) del primer beat y del primer downbeat (inicio de compás). */
  firstBeat: number;
  firstDownbeat: number;
  /** Muestras por beat (= 60 / bpm · sampleRate). */
  beatLen: number;
  /** Tonalidad, p. ej. "La menor", y su código Camelot ("8A"). */
  key: string;
  camelot: string;
  lufs: number;
  /** Energía RMS (0..1) por compás desde el primer downbeat. */
  energy: number[];
  /** Compases de intro y de outro (energía baja al inicio y al final). */
  introBars: number;
  outroBars: number;
  length: number;
  sampleRate: number;
}

export const ANALYSIS_VERSION = 1;

/* ---------- FFT (radix 2, in situ) ---------- */

export function fft(re: Float32Array, im: Float32Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const a = i + j;
        const b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

const mono = (ch: Float32Array[]) => {
  if (ch.length === 1 || ch[1] === ch[0]) return ch[0];
  const m = new Float32Array(ch[0].length);
  for (let i = 0; i < m.length; i++) m[i] = (ch[0][i] + ch[1][i]) * 0.5;
  return m;
};

/* ---------- Onsets ---------- */

const HOP = 512;
const WIN = 1024;

/** Envolvente de ataques (flujo espectral) y su versión de graves (< 150 Hz), una por cada HOP muestras. */
export function onsetEnvelope(x: Float32Array, sr: number): { flux: Float32Array; low: Float32Array } {
  const frames = Math.max(0, Math.floor((x.length - WIN) / HOP) + 1);
  const flux = new Float32Array(frames);
  const low = new Float32Array(frames);
  const re = new Float32Array(WIN);
  const im = new Float32Array(WIN);
  const prev = new Float32Array(WIN / 2);
  const win = new Float32Array(WIN).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WIN));
  const lowBin = Math.max(1, Math.round((150 * WIN) / sr));
  for (let f = 0; f < frames; f++) {
    const o = f * HOP;
    for (let i = 0; i < WIN; i++) {
      re[i] = x[o + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    let s = 0;
    let sl = 0;
    for (let k = 1; k < WIN / 2; k++) {
      const mag = Math.log1p(100 * Math.hypot(re[k], im[k]));
      const d = mag - prev[k];
      if (d > 0) {
        s += d;
        if (k <= lowBin) sl += d;
      }
      prev[k] = mag;
    }
    flux[f] = s;
    low[f] = sl;
  }
  // Quitar la media local (deja solo los picos)
  const out = new Float32Array(frames);
  const w = 8;
  for (let f = 0; f < frames; f++) {
    let m = 0;
    let n = 0;
    for (let j = Math.max(0, f - w); j <= Math.min(frames - 1, f + w); j++, n++) m += flux[j];
    out[f] = Math.max(0, flux[f] - m / n);
  }
  return { flux: out, low };
}

/* ---------- Tempo y beats ---------- */

/** BPM por autocorrelación de la envolvente, con preferencia suave por ~120 BPM. */
export function estimateTempo(env: Float32Array, sr: number, minBpm = 70, maxBpm = 180): number {
  const fps = sr / HOP;
  const minLag = Math.floor((60 * fps) / maxBpm);
  const maxLag = Math.ceil((60 * fps) / minBpm);
  const ac = new Float32Array(maxLag + 2);
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
    let s = 0;
    for (let i = lag; i < env.length; i++) s += env[i] * env[i - lag];
    ac[lag] = s / (env.length - lag);
  }
  let best = minLag;
  let bestScore = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = (60 * fps) / lag;
    // Prior log-gaussiano alrededor de 120 BPM (evita confundir doble/mitad de tempo)
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.9, 2));
    // Sumar armónicos (2 y 4 beats) refuerza el período correcto
    const score = (ac[lag] + 0.5 * (ac[lag * 2] ?? 0) + 0.25 * (ac[lag * 4] ?? 0)) * prior;
    if (score > bestScore) {
      bestScore = score;
      best = lag;
    }
  }
  // Interpolación parabólica para afinar el período
  const a = ac[best - 1];
  const b = ac[best];
  const c = ac[best + 1];
  const den = a - 2 * b + c;
  const off = den !== 0 ? (0.5 * (a - c)) / den : 0;
  const lag = best + Math.max(-0.5, Math.min(0.5, off));
  return (60 * fps) / lag;
}

/**
 * Afina el BPM con un "peine" sobre TODA la canción: con muchos beats, un error
 * pequeño de tempo se acumula y se nota, así que la precisión llega a ~0,02 BPM.
 */
export function refineTempo(env: Float32Array, sr: number, bpm: number): number {
  const fps = sr / HOP;
  const score = (b: number) => {
    const period = (60 * fps) / b;
    let best = 0;
    for (let s = 0; s < 24; s++) {
      const phi = (s / 24) * period;
      let sc = 0;
      for (let t = phi; t < env.length - 1; t += period) {
        const i = Math.floor(t);
        const fr = t - i;
        sc += env[i] * (1 - fr) + env[i + 1] * fr;
      }
      if (sc > best) best = sc;
    }
    return best;
  };
  let best = bpm;
  let bestScore = score(bpm);
  for (const step of [0.1, 0.02]) {
    const center = best;
    const span = step === 0.1 ? bpm * 0.02 : 0.12;
    for (let b = center - span; b <= center + span + 1e-9; b += step) {
      const sc = score(b);
      if (sc > bestScore) {
        bestScore = sc;
        best = b;
      }
    }
  }
  return best;
}

/**
 * Ajusta la grilla a la muestra: busca, cerca de cada beat, dónde sube más la
 * energía (envolvente fina de 64 muestras) y corrige con la mediana del desvío.
 */
function refineBeatOffset(x: Float32Array, firstBeat: number, beatLen: number): number {
  const H = 64;
  const n = Math.floor(x.length / H);
  const e = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = 0; j < H; j++) s += x[i * H + j] * x[i * H + j];
    e[i] = Math.sqrt(s / H);
  }
  const offs: number[] = [];
  const reach = Math.round(HOP / H) * 2;
  for (let k = 0; k < 96; k++) {
    const c = Math.round((firstBeat + k * beatLen) / H);
    if (c - reach < 1 || c + reach >= n) continue;
    let best = 0;
    let bestD = -Infinity;
    for (let d = -reach; d <= reach; d++) {
      const rise = e[c + d] - e[c + d - 1];
      if (rise > bestD) {
        bestD = rise;
        best = d;
      }
    }
    offs.push(best * H - H / 2);
  }
  if (!offs.length) return firstBeat;
  offs.sort((a, b) => a - b);
  return firstBeat + offs[Math.floor(offs.length / 2)];
}

/** Fase de la grilla: el desfase (en cuadros) que más coincide con los ataques. */
function bestPhase(env: Float32Array, period: number, steps: number): number {
  let best = 0;
  let bestScore = -Infinity;
  for (let s = 0; s < steps; s++) {
    const phi = (s / steps) * period;
    let score = 0;
    for (let t = phi; t < env.length; t += period) {
      const i = Math.round(t);
      // Tolerancia de ±1 cuadro
      score += Math.max(env[i] ?? 0, 0.6 * (env[i - 1] ?? 0), 0.6 * (env[i + 1] ?? 0));
    }
    if (score > bestScore) {
      bestScore = score;
      best = phi;
    }
  }
  return best;
}

/* ---------- Tonalidad ---------- */

// Perfiles de Krumhansl-Schmuckler
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const NOTES = ['Do', 'Do#', 'Re', 'Mib', 'Mi', 'Fa', 'Fa#', 'Sol', 'Lab', 'La', 'Sib', 'Si'];
// Camelot: mayor = "B", menor = "A". Índice = nota (0 = Do).
const CAMELOT_MAJOR = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1];
const CAMELOT_MINOR = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10];

export function camelotOf(tonic: number, minor: boolean): string {
  return `${(minor ? CAMELOT_MINOR : CAMELOT_MAJOR)[((tonic % 12) + 12) % 12]}${minor ? 'A' : 'B'}`;
}

/** Tonalidad por cromagrama + correlación con los perfiles de Krumhansl. */
export function estimateKey(x: Float32Array, sr: number): { key: string; camelot: string; tonic: number; minor: boolean } {
  const N = 4096;
  const chroma = new Float64Array(12);
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  const hop = N * 2;
  const minBin = Math.ceil((55 * N) / sr);
  const maxBin = Math.floor((2000 * N) / sr);
  const pcOfBin = new Int8Array(N / 2).fill(-1);
  for (let k = minBin; k <= maxBin && k < N / 2; k++) {
    const f = (k * sr) / N;
    pcOfBin[k] = (((Math.round(12 * Math.log2(f / 440)) + 9) % 12) + 12) % 12; // 0 = Do
  }
  for (let o = 0; o + N <= x.length; o += hop) {
    for (let i = 0; i < N; i++) {
      re[i] = x[o + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
      im[i] = 0;
    }
    fft(re, im);
    for (let k = minBin; k <= maxBin && k < N / 2; k++) {
      const pc = pcOfBin[k];
      if (pc >= 0) chroma[pc] += Math.hypot(re[k], im[k]);
    }
  }
  const corr = (profile: number[], rot: number) => {
    const mx = chroma.reduce((a, b) => a + b, 0) / 12;
    const my = profile.reduce((a, b) => a + b, 0) / 12;
    let num = 0;
    let dx = 0;
    let dy = 0;
    for (let i = 0; i < 12; i++) {
      const a = chroma[(i + rot) % 12] - mx;
      const b = profile[i] - my;
      num += a * b;
      dx += a * a;
      dy += b * b;
    }
    return num / Math.sqrt(dx * dy || 1);
  };
  let best = { tonic: 0, minor: false, r: -Infinity };
  for (let t = 0; t < 12; t++) {
    for (const minor of [false, true]) {
      const r = corr(minor ? MINOR : MAJOR, t);
      if (r > best.r) best = { tonic: t, minor, r };
    }
  }
  return {
    key: `${NOTES[best.tonic]} ${best.minor ? 'menor' : 'mayor'}`,
    camelot: camelotOf(best.tonic, best.minor),
    tonic: best.tonic,
    minor: best.minor,
  };
}

/** Compatibilidad Camelot: mismo número, ±1, o mismo número con la otra letra (relativa). */
export function camelotCompatible(a: string, b: string): boolean {
  const pa = /^(\d+)([AB])$/.exec(a);
  const pb = /^(\d+)([AB])$/.exec(b);
  if (!pa || !pb) return true;
  const na = Number(pa[1]);
  const nb = Number(pb[1]);
  const d = Math.min((na - nb + 12) % 12, (nb - na + 12) % 12);
  return (pa[2] === pb[2] && d <= 1) || (d === 0 && pa[2] !== pb[2]);
}

/* ---------- Sonoridad (ITU-R BS.1770-4) ---------- */

/** Filtro K (estantería alta + pasa altos) para cualquier frecuencia de muestreo (fórmulas de pyloudnorm). */
function kFilter(sr: number) {
  const biquad = (b: number[], a: number[]) => {
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    return (x: number) => {
      const y = b[0] * x + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      return y;
    };
  };
  // Estantería alta
  const G = 3.999843853973347;
  const f0 = 1681.974450955533;
  const Q = 0.7071752369554196;
  const K = Math.tan((Math.PI * f0) / sr);
  const Vh = Math.pow(10, G / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  const a0 = 1 + K / Q + K * K;
  const shelf = biquad(
    [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0],
    [1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0],
  );
  // Pasa altos
  const f1 = 38.13547087602444;
  const Q1 = 0.5003270373238773;
  const K1 = Math.tan((Math.PI * f1) / sr);
  const a01 = 1 + K1 / Q1 + K1 * K1;
  const hp = biquad([1, -2, 1], [1, (2 * (K1 * K1 - 1)) / a01, (1 - K1 / Q1 + K1 * K1) / a01]);
  return (x: number) => hp(shelf(x));
}

/** Sonoridad integrada en LUFS (con las compuertas absoluta y relativa). */
export function integratedLufs(ch: Float32Array[], sr: number): number {
  const n = ch[0].length;
  const block = Math.round(0.4 * sr);
  const step = Math.round(0.1 * sr);
  if (n < block) return -70;
  const sq = ch.slice(0, 2).map((c) => {
    const f = kFilter(sr);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const v = f(c[i]);
      out[i] = v * v;
    }
    return out;
  });
  // Suma acumulada para medias por bloque
  const cum = sq.map((s) => {
    const c = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) c[i + 1] = c[i] + s[i];
    return c;
  });
  const z: number[] = [];
  for (let o = 0; o + block <= n; o += step) {
    let sum = 0;
    for (const c of cum) sum += (c[o + block] - c[o]) / block;
    z.push(sum);
  }
  const l = (v: number) => -0.691 + 10 * Math.log10(v || 1e-12);
  const abs = z.filter((v) => l(v) > -70);
  if (!abs.length) return -70;
  const rel = l(abs.reduce((a, b) => a + b, 0) / abs.length) - 10;
  const gated = abs.filter((v) => l(v) > rel);
  return l(gated.reduce((a, b) => a + b, 0) / gated.length);
}

/* ---------- Todo junto ---------- */

export function analyze(ch: Float32Array[], sr: number): Analysis {
  const x = mono(ch);
  const { flux, low } = onsetEnvelope(x, sr);
  const bpm = refineTempo(flux, sr, estimateTempo(flux, sr));
  const period = (60 * sr) / HOP / bpm; // cuadros por beat
  const phi = bestPhase(flux, period, 64);
  const beatLen = (60 * sr) / bpm;
  const refined = refineBeatOffset(x, phi * HOP + WIN / 2, beatLen);
  // Downbeat: de las 4 fases posibles del compás, la que tiene más graves (bombo) en el beat
  let bestD = 0;
  let bestScore = -Infinity;
  for (let d = 0; d < 4; d++) {
    let score = 0;
    for (let t = phi + d * period; t < low.length; t += 4 * period) score += low[Math.round(t)] ?? 0;
    if (score > bestScore) {
      bestScore = score;
      bestD = d;
    }
  }
  // Llevar el beat y el downbeat a su primera aparición dentro de la canción (sin perder la fase del compás)
  const first = (t: number, step: number) => {
    let v = t - Math.floor(t / step) * step;
    if (v < 0) v += step;
    return Math.round(v);
  };
  const firstBeat = first(refined, beatLen);
  const firstDownbeat = first(refined + bestD * beatLen, beatLen * 4);
  // Energía por compás
  const bar = beatLen * 4;
  const energy: number[] = [];
  for (let s = firstDownbeat; s + bar <= x.length; s += bar) {
    let e = 0;
    const a = Math.round(s);
    const b = Math.round(s + bar);
    for (let i = a; i < b; i += 4) e += x[i] * x[i];
    energy.push(Math.sqrt(e / ((b - a) / 4)));
  }
  const sorted = [...energy].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  let introBars = 0;
  while (introBars < energy.length && energy[introBars] < 0.6 * median) introBars++;
  let outroBars = 0;
  while (outroBars < energy.length - introBars && energy[energy.length - 1 - outroBars] < 0.6 * median) outroBars++;
  const peak = Math.max(1e-9, ...energy);
  const k = estimateKey(x, sr);
  return {
    v: ANALYSIS_VERSION,
    bpm: Math.round(bpm * 100) / 100,
    firstBeat,
    firstDownbeat,
    beatLen,
    key: k.key,
    camelot: k.camelot,
    lufs: Math.round(integratedLufs(ch, sr) * 10) / 10,
    energy: energy.map((e) => Math.round((e / peak) * 1000) / 1000),
    introBars,
    outroBars,
    length: x.length,
    sampleRate: sr,
  };
}
