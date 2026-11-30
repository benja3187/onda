/**
 * Pistas sintéticas para probar el análisis y el automix: bombo en el tiempo 1
 * de cada compás, clics en los demás tiempos y un acorde sostenido (para la
 * tonalidad). Se usan en los tests (y se pueden escuchar).
 */

export interface SynthOptions {
  bpm: number;
  seconds: number;
  sampleRate: number;
  /** Desfase del primer downbeat (s). */
  offset?: number;
  /** Notas del acorde en Hz (por defecto La menor). */
  chord?: number[];
  /** Compases de silencio al inicio y al final (intro/outro). */
  quietBars?: number;
}

export function clickTrack(o: SynthOptions): Float32Array[] {
  const sr = o.sampleRate;
  const n = Math.round(o.seconds * sr);
  const x = new Float32Array(n);
  const beat = (60 / o.bpm) * sr;
  const off = Math.round((o.offset ?? 0) * sr);
  const chord = o.chord ?? [220, 261.63, 329.63];
  const quiet = (o.quietBars ?? 0) * 4 * beat;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    // Acorde suave todo el tiempo (más bajo en intro/outro)
    const loud = i < off + quiet || i > n - quiet ? 0.2 : 1;
    let v = 0;
    for (const f of chord) v += Math.sin(2 * Math.PI * f * t) * 0.04 * loud;
    x[i] = v;
  }
  for (let k = 0; off + k * beat < n; k++) {
    const s = Math.round(off + k * beat);
    const down = k % 4 === 0;
    const len = Math.round(sr * (down ? 0.12 : 0.03));
    for (let j = 0; j < len && s + j < n; j++) {
      const t = j / sr;
      const env = Math.exp(-t * (down ? 30 : 120));
      // Bombo grave en el 1; clic agudo en los demás
      x[s + j] += down ? Math.sin(2 * Math.PI * (55 + 60 * Math.exp(-t * 40)) * t) * 0.8 * env : Math.sin(2 * Math.PI * 3000 * t) * 0.35 * env;
    }
  }
  return [x, x];
}
