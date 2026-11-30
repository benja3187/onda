/**
 * Modelo NO destructivo de la línea de tiempo.
 *
 * Los audios originales ("sources") nunca se modifican. La línea de tiempo es
 * una lista ordenada de segmentos; cada segmento apunta a un rango
 * [start, end) de muestras dentro de un source. Cortar, pegar, eliminar o
 * unir solo cambia esta lista, por eso todo es instantáneo y deshacer es barato.
 *
 * Todas las posiciones están en MUESTRAS (no segundos) y en la frecuencia del
 * proyecto, que es igual para todos los sources (se re-muestrean al importar).
 */

export interface Segment {
  id: string;
  sourceId: string;
  /** Muestra inicial dentro del source (incluida). */
  start: number;
  /** Muestra final dentro del source (excluida). */
  end: number;
}

let counter = 0;
export const newId = (prefix = 'seg') =>
  `${prefix}_${Date.now().toString(36)}_${(counter++).toString(36)}`;

export const segLength = (s: Segment) => s.end - s.start;

export const totalLength = (segs: Segment[]) =>
  segs.reduce((acc, s) => acc + segLength(s), 0);

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Divide la lista en `pos` para que exista un borde exacto ahí. */
export function splitAt(segs: Segment[], pos: number): Segment[] {
  const out: Segment[] = [];
  let t = 0;
  for (const s of segs) {
    const len = segLength(s);
    if (pos > t && pos < t + len) {
      const cut = s.start + (pos - t);
      out.push({ ...s, id: newId(), end: cut });
      out.push({ ...s, id: newId(), start: cut });
    } else {
      out.push(s);
    }
    t += len;
  }
  return out;
}

/** Devuelve los segmentos que cubren [a, b) de la línea de tiempo (copia). */
export function sliceRange(segs: Segment[], a: number, b: number): Segment[] {
  const total = totalLength(segs);
  a = clamp(Math.round(a), 0, total);
  b = clamp(Math.round(b), 0, total);
  if (b <= a) return [];
  const out: Segment[] = [];
  let t = 0;
  for (const s of segs) {
    const len = segLength(s);
    const s0 = Math.max(a, t);
    const s1 = Math.min(b, t + len);
    if (s1 > s0) {
      out.push({
        id: newId(),
        sourceId: s.sourceId,
        start: s.start + (s0 - t),
        end: s.start + (s1 - t),
      });
    }
    t += len;
  }
  return out;
}

/** Elimina [a, b) y junta lo que queda. */
export function removeRange(segs: Segment[], a: number, b: number): Segment[] {
  const total = totalLength(segs);
  return [...sliceRange(segs, 0, a), ...sliceRange(segs, b, total)];
}

/** Inserta `ins` en la posición `pos`. */
export function insertAt(segs: Segment[], pos: number, ins: Segment[]): Segment[] {
  const total = totalLength(segs);
  pos = clamp(Math.round(pos), 0, total);
  const fresh = ins.map((s) => ({ ...s, id: newId() }));
  return [...sliceRange(segs, 0, pos), ...fresh, ...sliceRange(segs, pos, total)];
}

/** Reemplaza [a, b) por `ins`. */
export function replaceRange(segs: Segment[], a: number, b: number, ins: Segment[]): Segment[] {
  return insertAt(removeRange(segs, a, b), a, ins);
}

/** Une segmentos contiguos del mismo source (mantiene la lista ordenada y corta). */
export function compact(segs: Segment[]): Segment[] {
  const out: Segment[] = [];
  for (const s of segs) {
    if (segLength(s) <= 0) continue;
    const last = out[out.length - 1];
    if (last && last.sourceId === s.sourceId && last.end === s.start) {
      out[out.length - 1] = { ...last, end: s.end };
    } else {
      out.push(s);
    }
  }
  return out;
}

/** Bordes (en la línea de tiempo) donde termina un segmento y empieza otro. */
export function boundaries(segs: Segment[]): number[] {
  const out: number[] = [];
  let t = 0;
  for (let i = 0; i < segs.length - 1; i++) {
    t += segLength(segs[i]);
    out.push(t);
  }
  return out;
}

/** Ids de los sources que usa alguna de las listas (actual, historial, portapapeles…). */
export function referencedSourceIds(lists: (Segment[] | null | undefined)[]): Set<string> {
  const ids = new Set<string>();
  for (const l of lists) if (l) for (const s of l) ids.add(s.sourceId);
  return ids;
}

/**
 * Reescala posiciones de segmentos al cambiar la frecuencia de muestreo
 * (p. ej. proyecto creado a 44,1 kHz y abierto en un dispositivo a 48 kHz).
 * `lengthOf` da el largo del source ya re-muestreado, para no pasarse del final.
 * Se usa el mismo redondeo en ambos extremos, así dos segmentos contiguos del
 * mismo source siguen siendo contiguos. Los que quedan vacíos se descartan.
 */
export function rescaleSegments(
  segs: Segment[],
  ratio: number,
  lengthOf: (sourceId: string) => number = () => Infinity,
): Segment[] {
  const out: Segment[] = [];
  for (const s of segs) {
    const max = lengthOf(s.sourceId);
    const start = Math.min(Math.round(s.start * ratio), max);
    const end = Math.min(Math.round(s.end * ratio), max);
    if (end > start) out.push({ ...s, start, end });
  }
  return out;
}
