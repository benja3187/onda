import { Segment, segLength, totalLength, newId } from './timeline';

/** Audio original importado (o generado al procesar una selección). Nunca se modifica. */
export interface Source {
  id: string;
  name: string;
  sampleRate: number;
  /**
   * Siempre 2 canales (mono se duplica al importar). En el navegador son los
   * datos del propio `buffer` (una sola copia del audio en memoria).
   */
  channels: Float32Array[];
  /** AudioBuffer listo para Web Audio (lo crea el motor al registrar el source). */
  buffer?: AudioBuffer;
}

const sources = new Map<string, Source>();

/**
 * El motor se registra aquí para convertir cada source nuevo en un AudioBuffer
 * y quedarse con UNA copia del audio (en los tests no hay Web Audio y no se usa).
 */
let adopt: ((src: Source) => void) | null = null;
export const setSourceAdopter = (fn: (src: Source) => void) => (adopt = fn);

export function addSource(name: string, sampleRate: number, channels: Float32Array[], id = newId('src')): Source {
  const src: Source = { id, name, sampleRate, channels: toStereo(channels) };
  putSource(src);
  return src;
}

export function putSource(src: Source) {
  adopt?.(src);
  sources.set(src.id, src);
}

/** Bytes que ocupa un source en memoria (para el límite del historial). */
export const sourceBytes = (id: string) => {
  const s = sources.get(id);
  return s ? s.channels[0].length * s.channels.length * 4 : 0;
};

export const getSource = (id: string) => sources.get(id);
export const allSources = () => [...sources.values()];
export const clearSources = () => {
  sources.clear();
  seen.clear();
  levelsCache.clear();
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
      levelsCache.delete(id);
      removed.push(id);
    }
  }
  return removed;
}

export function toStereo(ch: Float32Array[]): Float32Array[] {
  if (ch.length >= 2) return [ch[0], ch[1]];
  // Los canales nunca se modifican: compartir el mismo arreglo ahorra una copia.
  return [ch[0], ch[0]];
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

/* ---------- Caché de picos (tipo mipmap) ---------- */

/** Un nivel guarda min/max (de ambos canales) por bloque de `block` muestras. */
export interface PeakLevel {
  block: number;
  min: Float32Array;
  max: Float32Array;
}

const BLOCKS = [256, 1024, 4096];
const levelsCache = new Map<string, PeakLevel[]>();

/** Construye los niveles 256 → 1024 → 4096 (cada uno a partir del anterior). */
export function buildLevels(ch: Float32Array[]): PeakLevel[] {
  const n = ch[0].length;
  const levels: PeakLevel[] = [];
  const b0 = BLOCKS[0];
  const m0 = Math.ceil(n / b0);
  const min = new Float32Array(m0);
  const max = new Float32Array(m0);
  for (let k = 0; k < m0; k++) {
    let lo = Infinity;
    let hi = -Infinity;
    const end = Math.min(n, (k + 1) * b0);
    for (const c of ch) {
      for (let i = k * b0; i < end; i++) {
        const v = c[i];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    min[k] = lo;
    max[k] = hi;
  }
  levels.push({ block: b0, min, max });
  for (let li = 1; li < BLOCKS.length; li++) {
    const prev = levels[li - 1];
    const f = BLOCKS[li] / prev.block;
    const m = Math.ceil(prev.min.length / f);
    const lmin = new Float32Array(m);
    const lmax = new Float32Array(m);
    for (let k = 0; k < m; k++) {
      let lo = Infinity;
      let hi = -Infinity;
      const end = Math.min(prev.min.length, (k + 1) * f);
      for (let j = k * f; j < end; j++) {
        if (prev.min[j] < lo) lo = prev.min[j];
        if (prev.max[j] > hi) hi = prev.max[j];
      }
      lmin[k] = lo;
      lmax[k] = hi;
    }
    levels.push({ block: BLOCKS[li], min: lmin, max: lmax });
  }
  return levels;
}

/**
 * Min/max EXACTO de las muestras [s0, s1) de un source: usa los bloques más
 * grandes que caben enteros y resuelve los bordes con niveles más finos y,
 * al final, con las muestras reales. Acumula en `acc`.
 */
export function rangeMinMax(
  ch: Float32Array[],
  levels: PeakLevel[],
  s0: number,
  s1: number,
  acc: { lo: number; hi: number },
  li = levels.length - 1,
) {
  if (s1 <= s0) return;
  // Bajar de nivel hasta que quepa al menos un bloque entero
  while (li >= 0) {
    const B = levels[li].block;
    const k0 = Math.ceil(s0 / B);
    const k1 = Math.floor(s1 / B);
    if (k1 > k0) {
      const L = levels[li];
      for (let k = k0; k < k1; k++) {
        if (L.min[k] < acc.lo) acc.lo = L.min[k];
        if (L.max[k] > acc.hi) acc.hi = L.max[k];
      }
      rangeMinMax(ch, levels, s0, k0 * B, acc, li - 1);
      rangeMinMax(ch, levels, k1 * B, s1, acc, li - 1);
      return;
    }
    li--;
  }
  for (const c of ch) {
    for (let i = s0; i < s1; i++) {
      const v = c[i];
      if (v < acc.lo) acc.lo = v;
      if (v > acc.hi) acc.hi = v;
    }
  }
}

function levelsFor(src: Source): PeakLevel[] {
  let l = levelsCache.get(src.id);
  if (!l) {
    l = buildLevels(src.channels);
    levelsCache.set(src.id, l);
  }
  return l;
}

/**
 * Picos min/max por columna de píxel para dibujar la forma de onda.
 * Exacto a cualquier zoom (no se salta muestras) gracias a la caché de niveles.
 */
export function peaks(
  segs: Segment[],
  viewStart: number,
  samplesPerPx: number,
  width: number,
): { min: Float32Array; max: Float32Array } {
  const min = new Float32Array(width);
  const max = new Float32Array(width);
  const starts: number[] = [];
  let acc = 0;
  for (const s of segs) {
    starts.push(acc);
    acc += segLength(s);
  }
  const useLevels = samplesPerPx >= BLOCKS[0];
  const mm = { lo: 0, hi: 0 };
  let si = 0;
  for (let x = 0; x < width; x++) {
    const a = Math.max(0, Math.floor(viewStart + x * samplesPerPx));
    const b = Math.min(acc, Math.max(a + 1, Math.floor(viewStart + (x + 1) * samplesPerPx)));
    mm.lo = 0;
    mm.hi = 0;
    if (b > a) {
      while (si < segs.length - 1 && starts[si + 1] <= a) si++;
      while (si > 0 && starts[si] > a) si--;
      // Recorre todos los segmentos que toca esta columna
      for (let j = si; j < segs.length && starts[j] < b; j++) {
        const seg = segs[j];
        const src = sources.get(seg.sourceId);
        if (!src) continue;
        const s0 = seg.start + Math.max(0, a - starts[j]);
        const s1 = seg.start + Math.min(segLength(seg), b - starts[j]);
        if (useLevels) rangeMinMax(src.channels, levelsFor(src), s0, s1, mm);
        else rangeMinMax(src.channels, [], s0, s1, mm);
      }
    }
    min[x] = mm.lo;
    max[x] = mm.hi;
  }
  return { min, max };
}
