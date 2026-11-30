/// <reference lib="webworker" />
/**
 * Web Worker: codifica WAV/MP3 y aplica procesos fuera del hilo de la interfaz,
 * para que la app no se congele con audios largos. Para cancelar, el hilo
 * principal simplemente termina el worker.
 */
import { encodeMp3, encodeWav } from './encode';
import { FxSpec, fxFromSpec } from './process';
import type { JobRequest, JobResponse } from './jobs';
import { measure, normalizeForSocial } from '../redes/dsp';

const post = (msg: JobResponse, transfer: Transferable[] = []) =>
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg, transfer);
const progress = (p: number) => post({ type: 'progress', p });

self.onmessage = async (e: MessageEvent<JobRequest>) => {
  const job = e.data;
  try {
    if (job.kind === 'wav') {
      const blob = encodeWav(job.channels, job.sampleRate, progress);
      post({ type: 'done', blob });
    } else if (job.kind === 'mp3') {
      const blob = await encodeMp3(job.channels, job.sampleRate, job.kbps, progress);
      post({ type: 'done', blob });
    } else if (job.kind === 'measure') {
      progress(0.3);
      post({ type: 'done', loudness: measure(job.channels, job.sampleRate) });
    } else if (job.kind === 'social') {
      progress(0.2);
      const out = normalizeForSocial(job.channels, job.sampleRate, job.lufs, job.ceiling);
      post({ type: 'done', channels: out }, out.map((c) => c.buffer));
    } else {
      const out = fxFromSpec(job.fx as FxSpec)(job.channels, job.sampleRate);
      post({ type: 'done', channels: out }, out.map((c) => c.buffer));
    }
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
