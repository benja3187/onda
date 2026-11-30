import { get, set, del, keys } from 'idb-keyval';
import { Segment, rescaleSegments } from '../audio/timeline';
import { Source, putSource, getSource, clearSources } from '../audio/sources';

/**
 * Guardado local en IndexedDB (dentro del navegador, en tu dispositivo).
 * - Cada source se guarda una sola vez bajo "src:<id>".
 * - El proyecto (segmentos y nombre) se guarda bajo "project".
 * - Los sources que ya nadie usa se borran (ver `saveProject`).
 */

export interface ProjectDoc {
  version: 1;
  name: string;
  segments: Segment[];
  sampleRate: number;
}

interface StoredSource {
  id: string;
  name: string;
  sampleRate: number;
  /** Versiones antiguas guardaban ArrayBuffer; las nuevas guardan el Float32Array directo (una copia menos). */
  left: ArrayBuffer | Float32Array;
  right: ArrayBuffer | Float32Array;
}

const saved = new Set<string>();
const SRC = 'src:';

const toF32 = (d: ArrayBuffer | Float32Array) => (d instanceof Float32Array ? d : new Float32Array(d));

async function saveSource(src: Source) {
  if (saved.has(src.id)) return;
  const doc: StoredSource = {
    id: src.id,
    name: src.name,
    sampleRate: src.sampleRate,
    // IndexedDB copia los datos al guardar (structured clone): no hace falta .slice().
    left: src.channels[0],
    right: src.channels[1],
  };
  await set(`${SRC}${src.id}`, doc);
  saved.add(src.id);
}

/** Ids de sources guardados en IndexedDB. */
async function storedSourceIds(): Promise<string[]> {
  return (await keys())
    .filter((k): k is string => typeof k === 'string' && k.startsWith(SRC))
    .map((k) => k.slice(SRC.length));
}

/** Borra de IndexedDB los sources que no están en `keep`. */
async function deleteUnused(keep: Set<string>) {
  for (const id of await storedSourceIds()) {
    if (!keep.has(id)) {
      await del(`${SRC}${id}`);
      saved.delete(id);
    }
  }
}

/**
 * Guarda el proyecto y los sources que siguen en uso (`keep`: lista actual,
 * deshacer/rehacer y portapapeles). Los demás se borran del dispositivo.
 */
export async function saveProject(doc: ProjectDoc, keep: Set<string>) {
  for (const id of keep) {
    const src = getSource(id);
    if (src) await saveSource(src);
  }
  await set('project', doc);
  await deleteUnused(keep);
}

export type Resampler = (ch: Float32Array[], fromRate: number, toRate: number) => Promise<Float32Array[]>;

export interface LoadResult {
  doc: ProjectDoc;
  /** Frecuencia original si hubo que re-muestrear, o null. */
  resampledFrom: number | null;
}

/**
 * Abre el proyecto guardado. Si se guardó con otra frecuencia de muestreo
 * (otro dispositivo, o el iPhone cambió de 44,1 a 48 kHz), re-muestrea los
 * sources a `targetRate`, reescala los segmentos y vuelve a guardar todo.
 */
export async function loadProject(targetRate: number, resample: Resampler): Promise<LoadResult | null> {
  let doc = (await get('project')) as ProjectDoc | undefined;
  if (!doc) return null;
  const ids = new Set(doc.segments.map((s) => s.sourceId));
  const needs = doc.sampleRate !== targetRate;
  const lengths = new Map<string, number>();
  for (const id of ids) {
    const s = (await get(`${SRC}${id}`)) as StoredSource | undefined;
    if (!s) continue;
    let channels = [toF32(s.left), toF32(s.right)];
    if (s.sampleRate !== targetRate) channels = await resample(channels, s.sampleRate, targetRate);
    const src: Source = { id: s.id, name: s.name, sampleRate: targetRate, channels };
    putSource(src);
    lengths.set(id, channels[0].length);
    if (s.sampleRate !== targetRate) await saveSource(src);
    else saved.add(s.id);
  }
  // Segmentos cuyo source no existe se descartan (evita una onda "fantasma" en silencio).
  let segments = doc.segments.filter((s) => lengths.has(s.sourceId));
  if (needs) segments = rescaleSegments(segments, targetRate / doc.sampleRate, (id) => lengths.get(id) ?? 0);
  const from = needs ? doc.sampleRate : null;
  if (needs || segments.length !== doc.segments.length) {
    doc = { ...doc, segments, sampleRate: targetRate };
    await set('project', doc);
  }
  // El historial de deshacer no se guarda: lo que no usa el proyecto ya no sirve.
  await deleteUnused(ids).catch(() => {});
  return { doc, resampledFrom: from };
}

/** Borra el proyecto y todos los audios guardados. */
export async function clearAll() {
  for (const k of await keys()) {
    if (typeof k === 'string' && (k.startsWith(SRC) || k === 'project')) await del(k);
  }
  saved.clear();
  clearSources();
}

/** Pide al navegador que no borre los datos (importante en iPhone). */
export async function requestPersistence() {
  try {
    if (navigator.storage?.persist) await navigator.storage.persist();
  } catch {
    /* no soportado */
  }
}

const mb = (b: number) => `${Math.round(b / 1024 / 1024)} MB`;

/** ¿El error es por falta de espacio? (Safari a veces lo reporta como UnknownError) */
export function isQuotaError(e: unknown): boolean {
  const err = e as { name?: string; code?: number; message?: string } | null;
  return !!err && (err.name === 'QuotaExceededError' || err.code === 22 || /quota/i.test(err.message ?? ''));
}

/** Mensaje claro para un error de guardado, con el espacio usado si se puede saber. */
export async function saveErrorMessage(e: unknown): Promise<string> {
  if (!isQuotaError(e)) return 'No se pudo guardar el proyecto en este dispositivo.';
  try {
    const est = await navigator.storage?.estimate?.();
    if (est?.usage != null && est.quota) {
      return `Sin espacio: Onda usa ${mb(est.usage)} de ${mb(est.quota)}. Exporta tu audio y empieza un proyecto nuevo.`;
    }
  } catch {
    /* sin estimación */
  }
  return 'Sin espacio en el dispositivo. Exporta tu audio y empieza un proyecto nuevo.';
}
