import type { FxSpec } from './process';
import type { Loudness } from '../redes/dsp';

/** Trabajos pesados que corren en el Web Worker (ver worker.ts). */
export type JobRequest =
  | { kind: 'wav'; channels: Float32Array[]; sampleRate: number }
  | { kind: 'mp3'; channels: Float32Array[]; sampleRate: number; kbps: number }
  | { kind: 'fx'; channels: Float32Array[]; sampleRate: number; fx: FxSpec }
  | { kind: 'measure'; channels: Float32Array[]; sampleRate: number }
  | { kind: 'social'; channels: Float32Array[]; sampleRate: number; lufs: number; ceiling: number };

export type JobResponse =
  | { type: 'progress'; p: number }
  | { type: 'done'; blob?: Blob; channels?: Float32Array[]; loudness?: Loudness }
  | { type: 'error'; message: string };

export class CancelledError extends Error {
  constructor() {
    super('Cancelado');
    this.name = 'CancelledError';
  }
}

export interface RunningJob<T> {
  promise: Promise<T>;
  cancel: () => void;
}

/**
 * Lanza un trabajo en un worker nuevo. Los canales se TRANSFIEREN (sin copia),
 * así que quien llama no debe volver a usarlos: pásale un render nuevo.
 */
function run(req: JobRequest, onProgress?: (p: number) => void): RunningJob<JobResponse & { type: 'done' }> {
  const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  let rejectFn: (e: Error) => void = () => {};
  const promise = new Promise<JobResponse & { type: 'done' }>((resolve, reject) => {
    rejectFn = reject;
    w.onmessage = (e: MessageEvent<JobResponse>) => {
      const m = e.data;
      if (m.type === 'progress') onProgress?.(m.p);
      else {
        w.terminate();
        if (m.type === 'done') resolve(m);
        else reject(new Error(m.message));
      }
    };
    w.onerror = (e) => {
      w.terminate();
      reject(new Error(e.message || 'Error en el worker'));
    };
  });
  w.postMessage(
    req,
    req.channels.map((c) => c.buffer),
  );
  return {
    promise,
    cancel: () => {
      w.terminate();
      rejectFn(new CancelledError());
    },
  };
}

export function encodeInWorker(
  kind: 'wav' | 'mp3',
  channels: Float32Array[],
  sampleRate: number,
  onProgress?: (p: number) => void,
): RunningJob<Blob> {
  const req: JobRequest = kind === 'wav' ? { kind, channels, sampleRate } : { kind, channels, sampleRate, kbps: 192 };
  const j = run(req, onProgress);
  return { promise: j.promise.then((m) => m.blob!), cancel: j.cancel };
}

export function fxInWorker(channels: Float32Array[], sampleRate: number, fx: FxSpec): RunningJob<Float32Array[]> {
  const j = run({ kind: 'fx', channels, sampleRate, fx });
  return { promise: j.promise.then((m) => m.channels!), cancel: j.cancel };
}

/** Mide sonoridad integrada, de corto plazo y pico real (en el worker). */
export function measureInWorker(channels: Float32Array[], sampleRate: number): RunningJob<Loudness> {
  const j = run({ kind: 'measure', channels, sampleRate });
  return { promise: j.promise.then((m) => m.loudness!), cancel: j.cancel };
}

/** Normaliza a `lufs` con pico real ≤ `ceiling` dBTP (en el worker). */
export function socialInWorker(channels: Float32Array[], sampleRate: number, lufs: number, ceiling: number): RunningJob<Float32Array[]> {
  const j = run({ kind: 'social', channels, sampleRate, lufs, ceiling });
  return { promise: j.promise.then((m) => m.channels!), cancel: j.cancel };
}
