/// <reference lib="webworker" />
/** Web Worker de análisis: así la interfaz no se congela con canciones largas. */
import { analyze } from './analysis';

self.onmessage = (e: MessageEvent<{ channels: Float32Array[]; sampleRate: number }>) => {
  try {
    const a = analyze(e.data.channels, e.data.sampleRate);
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ ok: true, analysis: a });
  } catch (err) {
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
