/**
 * Cambio de tempo SIN cambiar el tono (Signalsmith Stretch, WASM), renderizado
 * sin conexión. Se usa como acción sobre un clip: crea un audio nuevo con otro
 * largo (no destructivo). El tono en tiempo real es el efecto "pitch" (effects.ts).
 */
import { loadStretch } from './signalsmith';

/** `rate` > 1 = más rápido (más corto). Devuelve 2 canales de largo ≈ n / rate. */
export async function timeStretch(ch: Float32Array[], sampleRate: number, rate: number): Promise<Float32Array[]> {
  const n = ch[0].length;
  const outLen = Math.max(1, Math.round(n / rate));
  const OAC: typeof OfflineAudioContext = window.OfflineAudioContext || (window as any).webkitOfflineAudioContext;
  // Margen al final para que el algoritmo termine de vaciar su buffer interno
  const pad = Math.round(sampleRate * 0.5);
  const off = new OAC(2, outLen + pad, sampleRate);
  const SignalsmithStretch = await loadStretch();
  const node = await SignalsmithStretch(off, { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
  node.connect(off.destination);
  await node.addBuffers([ch[0].slice(), (ch[1] ?? ch[0]).slice()]);
  await node.schedule({ output: 0, active: true, input: 0, rate, semitones: 0 });
  const rendered: AudioBuffer = await new Promise((res, rej) => {
    off.oncomplete = (e) => res(e.renderedBuffer);
    const p = off.startRendering();
    if (p && typeof p.catch === 'function') p.catch(rej);
  });
  return [rendered.getChannelData(0).slice(0, outLen), rendered.getChannelData(1).slice(0, outLen)];
}
