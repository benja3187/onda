/**
 * Análisis en un worker, con caché por source en IndexedDB ("ana:<id>"):
 * una canción se analiza una sola vez.
 */
import { get, set } from 'idb-keyval';
import { ANALYSIS_VERSION, Analysis } from './analysis';
import { getSource } from '../audio/sources';

export async function analyzeSource(sourceId: string): Promise<Analysis> {
  const src = getSource(sourceId);
  if (!src) throw new Error('Audio no encontrado');
  const cached = (await get(`ana:${sourceId}`).catch(() => undefined)) as Analysis | undefined;
  if (cached && cached.v === ANALYSIS_VERSION && cached.sampleRate === src.sampleRate && cached.length === src.channels[0].length) {
    return cached;
  }
  // Copias propias para transferirlas (los canales del source son del AudioBuffer)
  const channels = [src.channels[0].slice(), (src.channels[1] ?? src.channels[0]).slice()];
  const w = new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module' });
  try {
    const a = await new Promise<Analysis>((resolve, reject) => {
      w.onmessage = (e) => (e.data.ok ? resolve(e.data.analysis) : reject(new Error(e.data.error)));
      w.onerror = (e) => reject(new Error(e.message || 'Error en el análisis'));
      w.postMessage({ channels, sampleRate: src.sampleRate }, channels.map((c) => c.buffer));
    });
    await set(`ana:${sourceId}`, a).catch(() => {});
    return a;
  } finally {
    w.terminate();
  }
}
