/**
 * Generador de efectos de sonido (SFX) por síntesis, en JS puro y determinista
 * (misma semilla = mismo sonido). Devuelve 2 canales a la frecuencia pedida.
 * Se guardan como sources normales (no destructivo) y van a una pista "SFX".
 */

export type SfxType = 'whoosh' | 'riser' | 'impact' | 'glitch' | 'pop' | 'swoosh' | 'beep';

export interface SfxParams {
  /** Duración en segundos. */
  duration: number;
  /** Tono: −12..+12 semitonos respecto del sonido base. */
  pitch: number;
  /** Intensidad 0..100 (volumen y brillo/aspereza). */
  intensity: number;
  seed?: number;
}

export const SFX: Record<SfxType, { name: string; def: SfxParams; min: number; max: number }> = {
  whoosh: { name: 'Whoosh', def: { duration: 1.2, pitch: 0, intensity: 70 }, min: 0.2, max: 4 },
  riser: { name: 'Riser (subida)', def: { duration: 3, pitch: 0, intensity: 70 }, min: 0.5, max: 10 },
  impact: { name: 'Impacto', def: { duration: 1.5, pitch: 0, intensity: 80 }, min: 0.2, max: 5 },
  glitch: { name: 'Glitch', def: { duration: 0.6, pitch: 0, intensity: 70 }, min: 0.1, max: 3 },
  pop: { name: 'Pop', def: { duration: 0.15, pitch: 0, intensity: 70 }, min: 0.05, max: 1 },
  swoosh: { name: 'Swoosh', def: { duration: 0.5, pitch: 0, intensity: 70 }, min: 0.1, max: 2 },
  beep: { name: 'Beep de censura', def: { duration: 0.8, pitch: 0, intensity: 60 }, min: 0.05, max: 5 },
};

export const SFX_TYPES = Object.keys(SFX) as SfxType[];

/** Generador de ruido determinista (xorshift32) en [-1, 1). */
function noise(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) / 4294967296) * 2 - 1;
  };
}

/** Filtro de estado variable (Chamberlin): pasa banda / pasa bajos con frecuencia variable por muestra. */
function svf() {
  let low = 0;
  let band = 0;
  return (x: number, fc: number, sr: number, q: number) => {
    const f = 2 * Math.sin((Math.PI * Math.min(fc, sr / 6)) / sr);
    low += f * band;
    const high = x - low - q * band;
    band += f * high;
    return { low, band, high };
  };
}

const semis = (st: number) => Math.pow(2, st / 12);
const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));

/** Genera el SFX. Normaliza el pico a la intensidad pedida (máx. −1 dBFS). */
export function generateSfx(type: SfxType, p: SfxParams, sr: number): Float32Array[] {
  const def = SFX[type];
  const dur = Math.max(def.min, Math.min(def.max, p.duration));
  const n = Math.max(1, Math.round(dur * sr));
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const rnd = noise(p.seed ?? 12345);
  const k = semis(p.pitch);
  const inten = Math.max(0, Math.min(100, p.intensity)) / 100;
  const fl = svf();
  const fr = svf();

  switch (type) {
    case 'whoosh':
    case 'swoosh': {
      // Ruido filtrado con un barrido que sube y baja; paneo que cruza de izquierda a derecha
      const f0 = (type === 'swoosh' ? 900 : 300) * k;
      const f1 = (type === 'swoosh' ? 7000 : 3500) * k * (0.6 + inten);
      for (let i = 0; i < n; i++) {
        const x = i / n;
        const env = Math.sin(Math.PI * Math.pow(x, type === 'swoosh' ? 0.6 : 0.8)) ** 2;
        const fc = f0 + (f1 - f0) * Math.sin(Math.PI * x);
        const nz = rnd();
        const b = fl(nz, fc, sr, 0.5).band;
        const pan = x; // 0 = izquierda, 1 = derecha
        L[i] = b * env * Math.cos((pan * Math.PI) / 2);
        R[i] = fr(nz, fc * 1.03, sr, 0.5).band * env * Math.sin((pan * Math.PI) / 2);
      }
      break;
    }
    case 'riser': {
      // Tono que sube una octava y media + ruido que se abre, con trémolo que acelera
      let ph = 0;
      for (let i = 0; i < n; i++) {
        const x = i / n;
        const f = 110 * k * Math.pow(2, x * 2.5);
        ph += (2 * Math.PI * f) / sr;
        const saw = ((ph / Math.PI) % 2) - 1;
        const trem = 0.75 + 0.25 * Math.sin(2 * Math.PI * (2 + x * 14) * (i / sr));
        const nz = fl(rnd(), 400 + x * 8000 * (0.5 + inten), sr, 0.7).band;
        const env = Math.pow(x, 1.6);
        const v = (saw * 0.5 * (0.4 + inten * 0.6) + nz * 0.8) * env * trem;
        L[i] = v;
        R[i] = v * (0.9 + 0.1 * Math.sin(ph * 0.01));
      }
      break;
    }
    case 'impact': {
      // Golpe grave con caída de tono + ráfaga de ruido + cola
      let ph = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const f = 50 * k + 90 * k * Math.exp(-t * 18);
        ph += (2 * Math.PI * f) / sr;
        const body = Math.sin(ph) * Math.exp(-t * (3.2 / dur) * 1.5);
        const click = rnd() * Math.exp(-t * 60) * (0.3 + inten * 0.7);
        const tail = fl(rnd(), 900 * k, sr, 0.9).low * Math.exp(-t * (4 / dur)) * 0.6;
        const v = body + click + tail;
        L[i] = v;
        R[i] = body + click * 0.9 + fr(rnd(), 950 * k, sr, 0.9).low * Math.exp(-t * (4 / dur)) * 0.6;
      }
      break;
    }
    case 'glitch': {
      // Trozos cortos de tonos y ruido con "bitcrush" y cortes
      let i = 0;
      while (i < n) {
        const len = Math.round(sr * (0.015 + Math.abs(rnd()) * 0.07));
        const kind = Math.abs(rnd());
        const f = (200 + Math.abs(rnd()) * 2400) * k;
        const bits = 2 + Math.round((1 - inten) * 6);
        const steps = Math.pow(2, bits);
        const hold = 1 + Math.round(Math.abs(rnd()) * 12);
        let held = 0;
        for (let j = 0; j < len && i < n; j++, i++) {
          if (kind < 0.15) {
            L[i] = R[i] = 0; // corte
            continue;
          }
          if (j % hold === 0) held = kind < 0.6 ? Math.sign(Math.sin((2 * Math.PI * f * j) / sr)) * 0.6 : rnd();
          const crushed = Math.round(held * steps) / steps;
          L[i] = crushed;
          R[i] = kind > 0.8 ? -crushed : crushed;
        }
      }
      break;
    }
    case 'pop': {
      // Seno corto con caída rápida de tono
      let ph = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const f = 300 * k + 900 * k * Math.exp(-t * 60);
        ph += (2 * Math.PI * f) / sr;
        const env = Math.min(1, t * 2000) * Math.exp(-t * (6 / dur));
        L[i] = R[i] = Math.sin(ph) * env;
      }
      break;
    }
    case 'beep': {
      // 1 kHz puro con bordes suaves de 5 ms
      const f = 1000 * k;
      const edge = Math.max(1, Math.round(sr * 0.005));
      for (let i = 0; i < n; i++) {
        const env = Math.min(1, i / edge, (n - 1 - i) / edge);
        L[i] = R[i] = Math.sin((2 * Math.PI * f * i) / sr) * env;
      }
      break;
    }
  }

  // Normalizar el pico a la intensidad (de −18 dBFS a −1 dBFS)
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  const targetDb = -18 + 17 * inten;
  const g = peak > 0 ? Math.pow(10, targetDb / 20) / peak : 0;
  for (let i = 0; i < n; i++) {
    L[i] = clamp1(L[i] * g);
    R[i] = clamp1(R[i] * g);
  }
  return [L, R];
}
