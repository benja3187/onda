/// <reference lib="webworker" />
/**
 * AudioWorklet de la puerta de ruido (no hay nodo nativo). La lógica está en
 * GateDSP (project/effects.ts), que tiene tests. Los parámetros llegan por mensaje.
 */
import { GateDSP } from '../../project/effects';

declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

class GateProcessor extends AudioWorkletProcessor {
  private dsp = new GateDSP(sampleRate);
  private p = { threshold: -45, attack: 2, release: 120, range: -80 };
  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent) => Object.assign(this.p, e.data);
  }
  process(inputs: Float32Array[][], outputs: Float32Array[][]) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || input.length === 0) {
      for (const ch of output) ch.fill(0);
      return true;
    }
    this.dsp.process(input, output, this.p);
    return true;
  }
}

registerProcessor('onda-gate', GateProcessor);
