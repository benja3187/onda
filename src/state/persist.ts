import { get, set, del, keys } from 'idb-keyval';
import { Segment } from '../audio/timeline';
import { Source, putSource, allSources, clearSources } from '../audio/sources';

/**
 * Guardado local en IndexedDB (dentro del navegador, en tu dispositivo).
 * - Cada source se guarda una sola vez bajo "src:<id>".
 * - El proyecto (segmentos y nombre) se guarda bajo "project".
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
  left: ArrayBuffer;
  right: ArrayBuffer;
}

const saved = new Set<string>();

export async function saveSource(src: Source) {
  if (saved.has(src.id)) return;
  const doc: StoredSource = {
    id: src.id,
    name: src.name,
    sampleRate: src.sampleRate,
    left: src.channels[0].slice().buffer,
    right: src.channels[1].slice().buffer,
  };
  await set(`src:${src.id}`, doc);
  saved.add(src.id);
}

export async function saveProject(doc: ProjectDoc) {
  await Promise.all(allSources().map(saveSource));
  await set('project', doc);
}

export async function loadProject(): Promise<ProjectDoc | null> {
  const doc = (await get('project')) as ProjectDoc | undefined;
  if (!doc) return null;
  const ids = new Set(doc.segments.map((s) => s.sourceId));
  for (const id of ids) {
    const s = (await get(`src:${id}`)) as StoredSource | undefined;
    if (!s) continue;
    putSource({
      id: s.id,
      name: s.name,
      sampleRate: s.sampleRate,
      channels: [new Float32Array(s.left), new Float32Array(s.right)],
    });
    saved.add(s.id);
  }
  return doc;
}

/** Borra el proyecto y todos los audios guardados. */
export async function clearAll() {
  for (const k of await keys()) {
    if (typeof k === 'string' && (k.startsWith('src:') || k === 'project')) await del(k);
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
