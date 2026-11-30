/**
 * Render PURO de un rango de una pista a muestras (2 canales), con la
 * ganancia y los fades de cada clip. Se usa para "Procesar" una selección:
 * el resultado se convierte en un source nuevo (no destructivo).
 * La mezcla de todas las pistas (volumen, paneo, efectos) la hace graph.renderMix.
 */
import { Track, clipLength, dbToGain } from './model';
import { fadeShape, scheduleTrack } from './schedule';

export function renderTrackRange(
  t: Track,
  a: number,
  b: number,
  getChannels: (sourceId: string) => Float32Array[] | undefined,
): Float32Array[] {
  const len = Math.max(0, b - a);
  const out = [new Float32Array(len), new Float32Array(len)];
  let writtenEnd = 0; // hasta dónde ya hay audio escrito (para saber si hay superposición)
  for (const play of scheduleTrack(t, a, b)) {
    const ch = getChannels(play.clip.sourceId);
    if (!ch) continue;
    const c = play.clip;
    const g = dbToGain(c.gain);
    const clen = clipLength(c);
    const plain = c.fadeIn === 0 && c.fadeOut === 0;
    // Caso común (clip sin fades ni ganancia, sin superponerse): copia directa, mucho más rápida.
    if (plain && g === 1 && play.when >= writtenEnd) {
      for (let k = 0; k < 2; k++) out[k].set(ch[k].subarray(play.offset, play.offset + play.duration), play.when);
      writtenEnd = play.when + play.duration;
      continue;
    }
    writtenEnd = Math.max(writtenEnd, play.when + play.duration);
    for (let k = 0; k < 2; k++) {
      const src = ch[k];
      const dst = out[k];
      for (let i = 0; i < play.duration; i++) {
        let v = src[play.offset + i] * g;
        if (!plain) {
          const p = play.startInClip + i; // posición dentro del clip
          if (p < c.fadeIn) v *= fadeShape(c.fadeCurve, p / c.fadeIn);
          if (p >= clen - c.fadeOut) v *= fadeShape(c.fadeCurve, (clen - p) / c.fadeOut);
        }
        // Clips superpuestos se suman
        dst[play.when + i] += v;
      }
    }
  }
  return out;
}
