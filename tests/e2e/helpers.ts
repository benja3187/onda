/** Utilidades compartidas por las pruebas e2e. */
import { Page } from '@playwright/test';

/** WAV PCM 16-bit con un tono, generado aquí mismo (no hace falta un archivo de prueba). */
export function makeWav(seconds: number, sampleRate = 44100, channels = 2, freq = 440, amp = 0.5): Buffer {
  const n = Math.round(seconds * sampleRate);
  const bytes = n * channels * 2;
  const b = Buffer.alloc(44 + bytes);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + bytes, 4);
  b.write('WAVE', 8);
  b.write('fmt ', 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(channels, 22);
  b.writeUInt32LE(sampleRate, 24);
  b.writeUInt32LE(sampleRate * channels * 2, 28);
  b.writeUInt16LE(channels * 2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(bytes, 40);
  let o = 44;
  for (let i = 0; i < n; i++) {
    const v = Math.round(Math.sin((2 * Math.PI * freq * i) / sampleRate) * amp * 0x7fff);
    for (let c = 0; c < channels; c++, o += 2) b.writeInt16LE(v, o);
  }
  return b;
}

/** Pico (0..1) y duración (s) de un WAV 16-bit exportado. */
export function wavInfo(buf: Buffer) {
  const ch = buf.readUInt16LE(22);
  const sr = buf.readUInt32LE(24);
  const bytes = buf.readUInt32LE(40);
  let peak = 0;
  for (let o = 44; o < 44 + bytes; o += 2) peak = Math.max(peak, Math.abs(buf.readInt16LE(o)) / 0x8000);
  return { peak, seconds: bytes / 2 / ch / sr };
}

/** Junta errores de la página y de la consola para exigir que no haya ninguno. */
export function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  return errors;
}

export const RULER_H = 22;
export const LANE_H = 120; // altura "Grande" (la predeterminada)
export const total = (page: Page) => page.locator('.info span', { hasText: 'Total' }).locator('b');
export const footer = (page: Page) => page.locator('footer');

export async function importWav(page: Page, name: string, wav: Buffer) {
  await page.locator('input[type=file]').first().setInputFiles({ name, mimeType: 'audio/wav', buffer: wav });
}
export async function addTrack(page: Page, name: string, wav: Buffer) {
  await page.getByTestId('add-track').setInputFiles({ name, mimeType: 'audio/wav', buffer: wav });
}

/** Punto (en pantalla) de una fracción del ancho, en la pista `lane`. */
export async function at(page: Page, frac: number, lane = 0) {
  const box = (await page.locator('.tl-lanes').boundingBox())!;
  return { x: box.x + box.width * frac, y: box.y + RULER_H + lane * LANE_H + LANE_H / 2, box };
}

export async function dragSelect(page: Page, fromFrac: number, toFrac: number, lane = 0) {
  const a = await at(page, fromFrac, lane);
  const b = await at(page, toFrac, lane);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, a.y, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
}

/** Acceso directo a IndexedDB de la app (para simular proyectos antiguos u otro dispositivo). */
export async function idb<T>(page: Page, fn: string): Promise<T> {
  return page.evaluate(async (body) => {
    const db: IDBDatabase = await new Promise((res, rej) => {
      const r = indexedDB.open('keyval-store');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const store = () => db.transaction('keyval', 'readwrite').objectStore('keyval');
    const get = (k: string) =>
      new Promise<any>((res) => {
        const r = store().get(k);
        r.onsuccess = () => res(r.result);
      });
    const put = (k: string, v: unknown) =>
      new Promise<void>((res) => {
        const r = store().put(v, k);
        r.onsuccess = () => res();
      });
    return new Function('get', 'put', `return (async () => { ${body} })()`)(get, put);
  }, fn) as Promise<T>;
}

/** Muestras de un WAV 16-bit exportado (canal izquierdo) y su frecuencia. */
export function wavSamples(buf: Buffer) {
  const ch = buf.readUInt16LE(22);
  const sr = buf.readUInt32LE(24);
  const bytes = buf.readUInt32LE(40);
  const n = bytes / 2 / ch;
  const left = new Float32Array(n);
  for (let i = 0; i < n; i++) left[i] = buf.readInt16LE(44 + i * ch * 2) / 0x8000;
  return { sr, left };
}

/** Nivel RMS de [a, b) (en segundos). */
export function rms(s: { sr: number; left: Float32Array }, a: number, b: number) {
  const i0 = Math.floor(a * s.sr);
  const i1 = Math.min(s.left.length, Math.floor(b * s.sr));
  let sum = 0;
  for (let i = i0; i < i1; i++) sum += s.left[i] * s.left[i];
  return Math.sqrt(sum / Math.max(1, i1 - i0));
}

/** Frecuencia aproximada de un tono por cruces por cero en [a, b) (segundos). */
export function toneFreq(s: { sr: number; left: Float32Array }, a: number, b: number) {
  const i0 = Math.floor(a * s.sr);
  const i1 = Math.min(s.left.length, Math.floor(b * s.sr));
  let crossings = 0;
  for (let i = i0 + 1; i < i1; i++) if (s.left[i - 1] < 0 && s.left[i] >= 0) crossings++;
  return crossings / ((i1 - i0) / s.sr);
}

/** Primera muestra (en segundos) que supera `thr`. */
export function onset(s: { sr: number; left: Float32Array }, thr = 0.05) {
  for (let i = 0; i < s.left.length; i++) if (Math.abs(s.left[i]) > thr) return i / s.sr;
  return Infinity;
}
