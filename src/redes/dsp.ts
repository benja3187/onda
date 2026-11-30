/**
 * DSP PURO para "redes y pulido": sonoridad de corto plazo y true peak
 * (ITU-R BS.1770-4), limitador con anticipación, ducking por envolvente,
 * reducción de ruido espectral y detección de silencios largos.
 */
import { fft, integratedLufs } from '../automix/analysis';

export { integratedLufs };

const db = (x: number) => (x > 0 ? 20 * Math.log10(x) : -Infinity);
const fromDb = (d: number) => Math.pow(10, d / 20);

/* ---------- True peak (BS.1770-4, anexo 2: sobremuestreo ×4) ---------- */

/** Filtro de interpolación ×4 (sinc con ventana de Hann, 48 coeficientes por fase). */
const TAPS = 12;
const PHASES = (() => {
  const L = 4;
  const out: Float32Array[] = [];
  for (let p = 0; p < L; p++) {
    const h = new Float32Array(TAPS);
    for (let k = 0; k < TAPS; k++) {
      const n = k * L + p - (TAPS * L) / 2;
      const x = n / L;
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const w = 0.5 + 0.5 * Math.cos((Math.PI * n) / ((TAPS * L) / 2));
      h[k] = sinc * w;
    }
    out.push(h);
  }
  return out;
})();

/** Pico real (entre muestras) en dBTP. */
export function truePeakDb(ch: Float32Array[]): number {
  let peak = 0;
  for (const c of ch) {
    for (let i = 0; i < c.length; i++) {
      const a = Math.abs(c[i]);
      if (a > peak) peak = a;
      // Solo vale la pena interpolar cerca de muestras altas
      if (a < peak * 0.5) continue;
      for (const h of PHASES) {
        let s = 0;
        for (let k = 0; k < TAPS; k++) s += h[k] * (c[i - k + TAPS / 2] ?? 0);
        if (Math.abs(s) > peak) peak = Math.abs(s);
      }
    }
  }
  return db(peak);
}

/** Sonoridad de corto plazo (ventanas de 3 s cada 1 s): devuelve la máxima, en LUFS. */
export function maxShortTermLufs(ch: Float32Array[], sr: number): number {
  const w = 3 * sr;
  if (ch[0].length < w) return integratedLufs(ch, sr);
  let max = -70;
  for (let o = 0; o + w <= ch[0].length; o += sr) {
    // Una ventana de 3 s sin compuertas = sonoridad de corto plazo
    const seg = ch.map((c) => c.subarray(o, o + w));
    max = Math.max(max, integratedLufs(seg, sr));
  }
  return max;
}

export interface Loudness {
  integrated: number;
  shortTermMax: number;
  truePeak: number;
}

export const measure = (ch: Float32Array[], sr: number): Loudness => ({
  integrated: integratedLufs(ch, sr),
  shortTermMax: maxShortTermLufs(ch, sr),
  truePeak: truePeakDb(ch),
});

/* ---------- Limitador con anticipación ---------- */

/**
 * Limita el pico de muestra a `ceilingDb` con 5 ms de anticipación (la ganancia baja
 * antes del golpe) y relajación suave. Devuelve canales nuevos.
 */
export function limit(ch: Float32Array[], sr: number, ceilingDb: number, releaseMs = 80): Float32Array[] {
  const n = ch[0].length;
  const ceil = fromDb(ceilingDb);
  const look = Math.max(1, Math.round(sr * 0.005));
  // Ganancia necesaria por muestra
  const need = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let p = 0;
    for (const c of ch) p = Math.max(p, Math.abs(c[i]));
    need[i] = p > ceil ? ceil / p : 1;
  }
  // Mínimo en la ventana de anticipación (cola deslizante)
  const g = new Float32Array(n);
  const dq: number[] = [];
  for (let i = 0; i < n + look; i++) {
    if (i < n) {
      while (dq.length && need[dq[dq.length - 1]] >= need[i]) dq.pop();
      dq.push(i);
    }
    const j = i - look;
    if (j >= 0) {
      while (dq.length && dq[0] < j) dq.shift();
      g[j] = dq.length ? need[dq[0]] : 1;
    }
  }
  // Ataque inmediato (ya anticipado) y relajación exponencial
  const rel = 1 - Math.exp(-1 / ((releaseMs / 1000) * sr));
  let cur = 1;
  for (let i = 0; i < n; i++) {
    cur = g[i] < cur ? g[i] : cur + (g[i] - cur) * rel;
    g[i] = Math.min(cur, g[i] < cur ? g[i] : cur);
  }
  return ch.map((c) => {
    const o = new Float32Array(n);
    for (let i = 0; i < n; i++) o[i] = c[i] * g[i];
    return o;
  });
}

/**
 * Normaliza a `targetLufs` y deja el pico real por debajo de `ceilingDbtp`
 * (sube o baja el volumen y limita si hace falta).
 */
export function normalizeForSocial(ch: Float32Array[], sr: number, targetLufs: number, ceilingDbtp: number): Float32Array[] {
  const lufs = integratedLufs(ch, sr);
  if (lufs <= -69) return ch.map((c) => c.slice());
  const g = fromDb(targetLufs - lufs);
  let out: Float32Array[] = ch.map((c) => c.map((v) => v * g));
  // Techo de muestra con margen: el pico real puede superar al de muestra ~0,5 dB
  for (let margin = 0.5; margin <= 2; margin += 0.5) {
    const lim = limit(out, sr, ceilingDbtp - margin);
    if (truePeakDb(lim) <= ceilingDbtp + 0.05) return lim;
    out = lim;
  }
  return out;
}

/* ---------- Ducking ---------- */

export interface DuckOptions {
  /** Cuánto baja la música (dB, positivo). */
  depth: number;
  /** Umbral de voz (dBFS RMS). */
  threshold: number;
  attackMs: number;
  releaseMs: number;
  /** Voz más corta que esto no cuenta (evita ruidos). */
  holdMs: number;
}

export const DUCK_DEFAULT: DuckOptions = { depth: 10, threshold: -38, attackMs: 80, releaseMs: 400, holdMs: 250 };

/**
 * Puntos de automatización de volumen (dB) para la música, a partir de la voz:
 * baja `depth` dB mientras hay voz, con rampas de ataque y relajación.
 */
export function duckingPoints(voice: Float32Array[], sr: number, o: DuckOptions = DUCK_DEFAULT): { pos: number; value: number }[] {
  const win = Math.round(sr * 0.05);
  const n = Math.floor(voice[0].length / win);
  const active: boolean[] = [];
  for (let k = 0; k < n; k++) {
    let s = 0;
    for (const c of voice) for (let i = k * win; i < (k + 1) * win; i++) s += c[i] * c[i];
    active.push(10 * Math.log10(s / (win * voice.length) + 1e-12) > o.threshold);
  }
  // Rellenar huecos cortos (respiraciones) y descartar ráfagas cortas
  const hold = Math.max(1, Math.round(o.holdMs / 50));
  for (let k = 0; k < n; k++) {
    if (!active[k]) {
      let j = k;
      while (j < n && !active[j]) j++;
      if (k > 0 && j < n && j - k <= hold) for (let x = k; x < j; x++) active[x] = true;
      k = j;
    }
  }
  const segs: [number, number][] = [];
  for (let k = 0; k < n; k++) {
    if (!active[k]) continue;
    let j = k;
    while (j < n && active[j]) j++;
    if (j - k >= hold) segs.push([k * win, j * win]);
    k = j;
  }
  const att = Math.round((o.attackMs / 1000) * sr);
  const rel = Math.round((o.releaseMs / 1000) * sr);
  const pts: { pos: number; value: number }[] = [];
  for (const [a, b] of segs) {
    const start = Math.max(0, a - att);
    // Si se junta con el anterior, seguir abajo
    const last = pts[pts.length - 1];
    if (last && last.value === 0 && start <= last.pos) {
      pts.pop();
      pts.pop();
    } else {
      pts.push({ pos: start, value: 0 });
    }
    pts.push({ pos: a, value: -o.depth }, { pos: b, value: -o.depth }, { pos: b + rel, value: 0 });
  }
  return pts;
}

/* ---------- Reducción de ruido (resta espectral) ---------- */

/**
 * Reducción de ruido por resta espectral: aprende el ruido de los cuadros más
 * silenciosos (10 %) y lo resta con un piso, con superposición y suma (Hann, 75 %).
 * `amount` 0..1: cuánto se resta.
 */
export function denoise(ch: Float32Array[], amount = 0.8): Float32Array[] {
  const N = 2048;
  const H = N / 4;
  const win = new Float32Array(N).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  return ch.map((x) => {
    const frames = Math.max(1, Math.floor((x.length - N) / H) + 1);
    const re = new Float32Array(N);
    const im = new Float32Array(N);
    const mags: Float32Array[] = [];
    const energy: number[] = [];
    for (let f = 0; f < frames; f++) {
      for (let i = 0; i < N; i++) {
        re[i] = (x[f * H + i] ?? 0) * win[i];
        im[i] = 0;
      }
      fft(re, im);
      const m = new Float32Array(N / 2 + 1);
      let e = 0;
      for (let k = 0; k <= N / 2; k++) {
        m[k] = Math.hypot(re[k], im[k]);
        e += m[k];
      }
      mags.push(m);
      energy.push(e);
    }
    // Perfil de ruido: promedio de los cuadros más silenciosos
    const quiet = energy.map((e, i) => [e, i] as const).sort((a, b) => a[0] - b[0]).slice(0, Math.max(1, Math.floor(frames * 0.1)));
    const noise = new Float32Array(N / 2 + 1);
    for (const [, i] of quiet) for (let k = 0; k <= N / 2; k++) noise[k] += mags[i][k] / quiet.length;
    const out = new Float32Array(x.length);
    const norm = new Float32Array(x.length);
    for (let f = 0; f < frames; f++) {
      for (let i = 0; i < N; i++) {
        re[i] = (x[f * H + i] ?? 0) * win[i];
        im[i] = 0;
      }
      fft(re, im);
      for (let k = 0; k <= N / 2; k++) {
        const m = mags[f][k];
        const g = m > 0 ? Math.max(0.08, (m - amount * 1.5 * noise[k]) / m) : 0;
        re[k] *= g;
        im[k] *= g;
        if (k > 0 && k < N / 2) {
          re[N - k] = re[k];
          im[N - k] = -im[k];
        }
      }
      // IFFT = FFT del conjugado
      for (let i = 0; i < N; i++) im[i] = -im[i];
      fft(re, im);
      for (let i = 0; i < N; i++) {
        const p = f * H + i;
        if (p >= x.length) break;
        out[p] += (re[i] / N) * win[i];
        norm[p] += win[i] * win[i];
      }
    }
    for (let i = 0; i < x.length; i++) out[i] = norm[i] > 1e-6 ? out[i] / norm[i] : 0;
    return out;
  });
}

/* ---------- Silencios largos ---------- */

/**
 * Tramos de silencio (por debajo de `thresholdDb`) más largos que `minMs`, recortados
 * para dejar `keepMs` de aire a cada lado. Devuelve [inicio, fin) en muestras.
 */
export function longSilences(ch: Float32Array[], sr: number, thresholdDb = -50, minMs = 700, keepMs = 150): [number, number][] {
  const win = Math.round(sr * 0.01);
  const n = Math.floor(ch[0].length / win);
  const thr = fromDb(thresholdDb);
  const out: [number, number][] = [];
  let start = -1;
  for (let k = 0; k <= n; k++) {
    let quiet = false;
    if (k < n) {
      let p = 0;
      for (const c of ch) for (let i = k * win; i < (k + 1) * win; i++) p = Math.max(p, Math.abs(c[i]));
      quiet = p < thr;
    }
    if (quiet && start < 0) start = k;
    if (!quiet && start >= 0) {
      const a = start * win;
      const b = k * win;
      if ((b - a) / sr >= minMs / 1000) {
        const keep = Math.round((keepMs / 1000) * sr);
        if (b - keep - (a + keep) > 0) out.push([a + keep, b - keep]);
      }
      start = -1;
    }
  }
  return out;
}

/* ---------- Grilla de beats ---------- */

/** Beats (muestras) cercanos a `pos` en la grilla {bpm, offset}: para el imán. */
export function nearbyBeats(grid: { bpm: number; offset: number }, sr: number, pos: number, span: number): number[] {
  const beat = (60 / grid.bpm) * sr;
  const k0 = Math.ceil((pos - span - grid.offset) / beat);
  const k1 = Math.floor((pos + span - grid.offset) / beat);
  const out: number[] = [];
  for (let k = Math.max(0, k0); k <= k1; k++) out.push(Math.round(grid.offset + k * beat));
  return out;
}
