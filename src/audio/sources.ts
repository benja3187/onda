import { Segment, segLength, totalLength, newId } from './timeline';

/** Audio original importado (o generado al procesar una selección). Nunca se modifica. */
export interface Source {
  id: string;
  name: string;
  sampleRate: number;
  /** Siempre 2 canales (mono se duplica al importar). */
  channels: Float32Array[];
}

const sources = new Map<string, Source>();

export function addSource(name: string, sampleRate: number, channels: Float32Array[]): Source {
  const src: Source = { id: newId('src'), name, sampleRate, channels: toStereo(channels) };
  sources.set(src.id, src);
  return src;
}

export function putSource(src: Source) {
  sources.set(src.id, src);
}

export const getSource = (id: string) => sources.get(id);
export const allSources = () => [...sources.values()];
export const clearSources = () => {
  sources.clear();
  seen.clear();
};

/**
 * Sources que ya aparecieron al menos una vez en el estado del editor.
 * Un source recién creado (p. ej. a mitad de una importación de varios archivos)
 * todavía no está en ninguna lista, y no debe borrarse por eso.
 */
const seen = new Set<string>();

/**
 * Libera de memoria los sources que ya no usa nadie (`keep` = lista actual +
 * deshacer/rehacer + portapapeles). Devuelve los ids eliminados.
 */
export function pruneSources(keep: Set<string>): string[] {
  for (const id of keep) if (sources.has(id)) seen.add(id);
  const removed: string[] = [];
  for (const id of [...sources.keys()]) {
    if (!keep.has(id) && seen.has(id)) {
      sources.delete(id);
      seen.delete(id);
      removed.push(id);
    }
  }
  return removed;
}

export function toStereo(ch: Float32Array[]): Float32Array[] {
  if (ch.length >= 2) return [ch[0], ch[1]];
  return [ch[0], ch[0].slice()];
}

/** Segmento que cubre un source completo. */
export const fullSegment = (src: Source): Segment => ({
  id: newId(),
  sourceId: src.id,
  start: 0,
  end: src.channels[0].length,
});

/** Convierte una lista de segmentos en muestras reales (2 canales). */
export function renderSegments(segs: Segment[]): Float32Array[] {
  const len = totalLength(segs);
  const out = [new Float32Array(len), new Float32Array(len)];
  let t = 0;
  for (const s of segs) {
    const src = sources.get(s.sourceId);
    if (src) {
      for (let c = 0; c < 2; c++) out[c].set(src.channels[c].subarray(s.start, s.end), t);
    }
    t += segLength(s);
  }
  return out;
}

/**
 * Picos min/max por columna de píxel para dibujar la forma de onda.
 * Recorre solo las muestras visibles, con un paso máximo para que sea rápido.
 */
export function peaks(
  segs: Segment[],
  viewStart: number,
  samplesPerPx: number,
  width: number,
): { min: Float32Array; max: Float32Array } {
  const min = new Float32Array(width);
  const max = new Float32Array(width);
  // Índice de segmentos por posición
  const starts: number[] = [];
  let acc = 0;
  for (const s of segs) {
    starts.push(acc);
    acc += segLength(s);
  }
  const step = Math.max(1, Math.floor(samplesPerPx / 64));
  let si = 0;
  for (let x = 0; x < width; x++) {
    const a = Math.floor(viewStart + x * samplesPerPx);
    const b = Math.floor(viewStart + (x + 1) * samplesPerPx);
    let lo = 0;
    let hi = 0;
    for (let p = a; p < Math.max(b, a + 1); p += step) {
      if (p < 0 || p >= acc) continue;
      while (si < segs.length - 1 && starts[si + 1] <= p) si++;
      while (si > 0 && starts[si] > p) si--;
      const seg = segs[si];
      const src = sources.get(seg.sourceId);
      if (!src) continue;
      const i = seg.start + (p - starts[si]);
      const v0 = src.channels[0][i];
      const v1 = src.channels[1][i];
      const v = Math.abs(v0) > Math.abs(v1) ? v0 : v1;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    min[x] = lo;
    max[x] = hi;
  }
  return { min, max };
}
