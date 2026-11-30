import { get, set, del, keys } from 'idb-keyval';
import { Project, ProjectV1, migrate, projectSourceIds } from '../project/model';
import { rescaleProject } from '../project/ops';
import { Source, putSource, getSource, clearSources } from '../audio/sources';
import { newId } from '../audio/timeline';

/**
 * Guardado local en IndexedDB (dentro del navegador, en tu dispositivo).
 * - Cada source se guarda una sola vez bajo "src:<id>".
 * - El proyecto (segmentos y nombre) se guarda bajo "project".
 * - Los sources que ya nadie usa se borran (ver `saveProject`).
 */


/**
 * Source guardado. Desde la 1R el audio va en TROZOS ("chunk:<id>:<n>") porque
 * Chromium no acepta registros de más de ~133 MB (una canción de 10 min estéreo
 * pesa 230 MB) y porque copiar un registro enorme congela la interfaz.
 * Las versiones antiguas guardaban `left`/`right` completos: se siguen leyendo.
 */
interface StoredSource {
  id: string;
  name: string;
  sampleRate: number;
  length?: number;
  chunks?: number;
  left?: ArrayBuffer | Float32Array;
  right?: ArrayBuffer | Float32Array;
}

interface StoredChunk {
  l: Float32Array;
  r: Float32Array;
}

const saved = new Set<string>();
const SRC = 'src:';
const CHUNK = 'chunk:';
/** Muestras por trozo: 1 Mi muestras = 4 MB por canal. */
export const CHUNK_SAMPLES = 1 << 20;

const toF32 = (d: ArrayBuffer | Float32Array) => (d instanceof Float32Array ? d : new Float32Array(d));
const chunkKey = (id: string, i: number) => `${CHUNK}${id}:${i}`;

async function saveSource(src: Source) {
  if (saved.has(src.id)) return;
  const n = src.channels[0].length;
  const chunks = Math.max(1, Math.ceil(n / CHUNK_SAMPLES));
  for (let i = 0; i < chunks; i++) {
    const a = i * CHUNK_SAMPLES;
    const b = Math.min(n, a + CHUNK_SAMPLES);
    // .slice(): un subarray se clonaría con TODO su buffer.
    const chunk: StoredChunk = { l: src.channels[0].slice(a, b), r: src.channels[1].slice(a, b) };
    await set(chunkKey(src.id, i), chunk);
  }
  // Los metadatos van al final: si existen, el audio está completo.
  const meta: StoredSource = { id: src.id, name: src.name, sampleRate: src.sampleRate, length: n, chunks };
  await set(`${SRC}${src.id}`, meta);
  saved.add(src.id);
}

async function readSource(meta: StoredSource): Promise<Float32Array[] | null> {
  if (meta.left && meta.right) return [toF32(meta.left), toF32(meta.right)]; // formato antiguo
  if (meta.length == null || meta.chunks == null) return null;
  const l = new Float32Array(meta.length);
  const r = new Float32Array(meta.length);
  for (let i = 0; i < meta.chunks; i++) {
    const c = (await get(chunkKey(meta.id, i))) as StoredChunk | undefined;
    if (!c) return null;
    l.set(c.l, i * CHUNK_SAMPLES);
    r.set(c.r, i * CHUNK_SAMPLES);
  }
  return [l, r];
}

/** Ids de sources con algo guardado (metadatos o trozos sueltos). */
async function storedSourceIds(): Promise<Map<string, IDBValidKey[]>> {
  const byId = new Map<string, IDBValidKey[]>();
  for (const k of await keys()) {
    if (typeof k !== 'string') continue;
    let id: string | null = null;
    if (k.startsWith(SRC)) id = k.slice(SRC.length);
    else if (k.startsWith(CHUNK)) id = k.slice(CHUNK.length, k.lastIndexOf(':'));
    if (id == null) continue;
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id)!.push(k);
  }
  return byId;
}

/** Borra de IndexedDB los sources (y sus trozos) que no están en `keep` ni en la biblioteca de SFX. */
async function deleteUnused(keep: Set<string>) {
  const lib = new Set((await listLibrary()).map((i) => i.sourceId));
  for (const [id, ks] of await storedSourceIds()) {
    if (keep.has(id) || lib.has(id)) continue;
    for (const k of ks) await del(k);
    saved.delete(id);
  }
}

/**
 * Guarda el proyecto y los sources que siguen en uso (`keep`: lista actual,
 * deshacer/rehacer y portapapeles). Los demás se borran del dispositivo.
 */
export function saveProject(doc: Project, keep: Set<string>, keepVideos: Set<string> = new Set()): Promise<void> {
  // En fila: un autoguardado nunca se cruza con el anterior.
  const run = async () => {
    for (const id of keep) {
      const src = getSource(id);
      if (src) await saveSource(src);
    }
    await set('project', doc);
    await deleteUnused(keep);
    // Videos que ya no usa el proyecto ni el historial
    if (doc.video) keepVideos.add(doc.video.id);
    for (const k of await keys()) {
      if (typeof k === 'string' && k.startsWith(VIDEO) && !keepVideos.has(k.slice(VIDEO.length))) await del(k);
    }
  };
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}
let queue: Promise<void> = Promise.resolve();

export type Resampler = (ch: Float32Array[], fromRate: number, toRate: number) => Promise<Float32Array[]>;

export interface LoadResult {
  project: Project;
  /** Frecuencia original si hubo que re-muestrear, o null. */
  resampledFrom: number | null;
  /** Versión con la que estaba guardado (1 = fase 1, se migró). */
  fromVersion: number;
}

/**
 * Abre el proyecto guardado (v1 o v2; v1 se migra a v2). Si se guardó con otra
 * frecuencia de muestreo (otro dispositivo, o el iPhone cambió de 44,1 a 48 kHz),
 * re-muestrea los sources a `targetRate`, reescala posiciones y vuelve a guardar.
 */
export async function loadProject(targetRate: number, resample: Resampler): Promise<LoadResult | null> {
  const stored = (await get('project')) as ProjectV1 | Project | undefined;
  if (!stored) return null;
  let project = migrate(stored);
  const ids = projectSourceIds(project);
  const needs = project.sampleRate !== targetRate;
  const lengths = new Map<string, number>();
  for (const id of ids) {
    const s = (await get(`${SRC}${id}`)) as StoredSource | undefined;
    if (!s) continue;
    let channels = await readSource(s);
    if (!channels) continue;
    if (s.sampleRate !== targetRate) channels = await resample(channels, s.sampleRate, targetRate);
    const src: Source = { id: s.id, name: s.name, sampleRate: targetRate, channels };
    putSource(src);
    lengths.set(id, src.channels[0].length);
    if (s.sampleRate !== targetRate) {
      // Borrar la versión anterior (puede tener más trozos) y guardar la convertida
      await deleteUnused(new Set([...(await storedSourceIds()).keys()].filter((k) => k !== id)));
      await saveSource(src);
    } else saved.add(s.id);
  }
  // Clips cuyo source no existe se descartan (evita audio "fantasma" en silencio).
  const missing = [...ids].some((id) => !lengths.has(id));
  if (missing) {
    project = {
      ...project,
      tracks: project.tracks.map((t) => ({ ...t, clips: t.clips.filter((c) => lengths.has(c.sourceId)) })),
    };
  }
  if (needs) project = rescaleProject(project, targetRate / project.sampleRate, (id) => lengths.get(id) ?? 0, targetRate);
  if (needs || missing || stored.version !== 2) await set('project', project);
  // El historial de deshacer no se guarda: lo que no usa el proyecto ya no sirve.
  await deleteUnused(ids).catch(() => {});
  return { project, resampledFrom: needs ? stored.sampleRate : null, fromVersion: stored.version };
}

/** Borra el proyecto, sus audios y su video (la biblioteca de SFX se conserva). */
export async function clearAll() {
  const lib = new Set((await listLibrary()).map((i) => i.sourceId));
  for (const [id, ks] of await storedSourceIds()) {
    if (lib.has(id)) continue;
    for (const k of ks) await del(k);
    saved.delete(id);
  }
  for (const k of await keys()) {
    if (typeof k === 'string' && (k.startsWith(VIDEO) || k === 'project')) await del(k);
  }
  clearSources();
}

/* ---------- Video de referencia ---------- */

const VIDEO = 'video:';

/** El video se guarda tal cual (Blob): no se decodifica, así no ocupa memoria. */
export const saveVideo = (id: string, data: Blob) => set(`${VIDEO}${id}`, data);
export const loadVideo = (id: string) => get(`${VIDEO}${id}`) as Promise<Blob | undefined>;

/* ---------- Biblioteca de SFX ---------- */

const LIB = 'lib:';

export interface LibraryItem {
  id: string;
  name: string;
  tags: string[];
  sourceId: string;
  /** Duración en segundos (para mostrar sin cargar el audio). */
  seconds: number;
  createdAt: number;
}

export async function listLibrary(): Promise<LibraryItem[]> {
  const out: LibraryItem[] = [];
  for (const k of await keys()) {
    if (typeof k === 'string' && k.startsWith(LIB)) {
      const it = (await get(k)) as LibraryItem | undefined;
      if (it) out.push(it);
    }
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

/** Guarda un audio en la biblioteca (queda disponible para cualquier proyecto). */
export async function addToLibrary(src: Source, name: string, tags: string[]): Promise<LibraryItem> {
  await saveSource(src);
  const item: LibraryItem = {
    id: newId('lib'),
    name,
    tags,
    sourceId: src.id,
    seconds: src.channels[0].length / src.sampleRate,
    createdAt: Date.now(),
  };
  await set(`${LIB}${item.id}`, item);
  return item;
}

export const updateLibraryItem = (item: LibraryItem) => set(`${LIB}${item.id}`, item);

/** Quita de la biblioteca (el audio se borra después si ningún proyecto lo usa). */
export const removeFromLibrary = (id: string) => del(`${LIB}${id}`);

/** Carga el audio de un SFX de la biblioteca en memoria (re-muestreado si hace falta). */
export async function loadLibrarySource(item: LibraryItem, targetRate: number, resample: Resampler): Promise<Source | null> {
  const loaded = getSource(item.sourceId);
  if (loaded) return loaded;
  const s = (await get(`${SRC}${item.sourceId}`)) as StoredSource | undefined;
  if (!s) return null;
  let channels = await readSource(s);
  if (!channels) return null;
  if (s.sampleRate !== targetRate) {
    channels = await resample(channels, s.sampleRate, targetRate);
    const src: Source = { id: s.id, name: s.name, sampleRate: targetRate, channels };
    // Guardar convertido (así coincide con las posiciones de los clips que lo usen)
    await deleteUnused(new Set([...(await storedSourceIds()).keys()].filter((k) => k !== s.id)));
    putSource(src);
    await saveSource(src);
    return src;
  }
  const src: Source = { id: s.id, name: s.name, sampleRate: s.sampleRate, channels };
  putSource(src);
  saved.add(src.id);
  return src;
}

/* ---------- Respaldo ---------- */

/**
 * Reemplaza el proyecto guardado por uno importado de un respaldo: guarda sus
 * audios (en su frecuencia original) y su video; luego se abre con `loadProject`,
 * que re-muestrea si hace falta.
 */
export async function replaceWithBackup(
  project: Project,
  sources: { id: string; name: string; sampleRate: number; channels: Float32Array[] }[],
  video: { id: string; data: Blob } | null,
) {
  await clearAll();
  for (const s of sources) {
    // Se guardan sin pasar por el motor (no hace falta AudioBuffer todavía)
    saved.delete(s.id);
    await saveSource({ id: s.id, name: s.name, sampleRate: s.sampleRate, channels: [s.channels[0], s.channels[1] ?? s.channels[0]] });
    saved.delete(s.id);
  }
  if (video) await saveVideo(video.id, video.data);
  await set('project', project);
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
