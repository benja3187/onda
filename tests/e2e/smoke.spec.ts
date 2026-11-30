import { test, expect, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

/** WAV PCM 16-bit con un tono, generado aquí mismo (no hace falta un archivo de prueba). */
function makeWav(seconds: number, sampleRate = 44100, channels = 2, freq = 440, amp = 0.5): Buffer {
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
function wavInfo(buf: Buffer) {
  const ch = buf.readUInt16LE(22);
  const sr = buf.readUInt32LE(24);
  const bytes = buf.readUInt32LE(40);
  let peak = 0;
  for (let o = 44; o < 44 + bytes; o += 2) peak = Math.max(peak, Math.abs(buf.readInt16LE(o)) / 0x8000);
  return { peak, seconds: bytes / 2 / ch / sr };
}

/** Junta errores de la página y de la consola para exigir que no haya ninguno. */
function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  return errors;
}

const RULER_H = 22;
const LANE_H = 68;
const total = (page: Page) => page.locator('.info span', { hasText: 'Total' }).locator('b');
const footer = (page: Page) => page.locator('footer');

async function importWav(page: Page, name: string, wav: Buffer) {
  await page.locator('input[type=file]').first().setInputFiles({ name, mimeType: 'audio/wav', buffer: wav });
}
async function addTrack(page: Page, name: string, wav: Buffer) {
  await page.getByTestId('add-track').setInputFiles({ name, mimeType: 'audio/wav', buffer: wav });
}

/** Punto (en pantalla) de una fracción del ancho, en la pista `lane`. */
async function at(page: Page, frac: number, lane = 0) {
  const box = (await page.locator('.tl-lanes').boundingBox())!;
  return { x: box.x + box.width * frac, y: box.y + RULER_H + lane * LANE_H + LANE_H / 2, box };
}

async function dragSelect(page: Page, fromFrac: number, toFrac: number, lane = 0) {
  const a = await at(page, fromFrac, lane);
  const b = await at(page, toFrac, lane);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, a.y, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
}

/** Acceso directo a IndexedDB de la app (para simular proyectos antiguos u otro dispositivo). */
async function idb<T>(page: Page, fn: string): Promise<T> {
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

test.beforeEach(async ({ page }) => {
  // Empezar siempre sin proyecto guardado
  await page.goto('./');
  await page.evaluate(() => indexedDB.deleteDatabase('keyval-store'));
  await page.reload();
});

test('una pista: editar, procesar, exportar, reproducir y recargar', async ({ page }) => {
  const errors = watchErrors(page);
  await importWav(page, 'tono.wav', makeWav(3));
  await expect(page.getByText('Audio importado')).toBeVisible();
  await expect(total(page)).toHaveText('0:03.00');

  // Seleccionar y cortar
  await dragSelect(page, 0.25, 0.5);
  await expect(page.locator('.info', { hasText: 'Selección' })).toBeVisible();
  await page.getByRole('button', { name: /Cortar/ }).click();
  const afterCut = await total(page).textContent();
  expect(afterCut).not.toBe('0:03.00');

  // Pegar, deshacer y rehacer
  await page.getByRole('button', { name: /Pegar/ }).click();
  await expect(total(page)).toHaveText('0:03.00');
  await page.getByRole('button', { name: /Deshacer/ }).click();
  await expect(total(page)).toHaveText(afterCut!);
  await page.getByRole('button', { name: /Rehacer/ }).click();
  await expect(total(page)).toHaveText('0:03.00');

  // Procesar una selección y luego la pista
  await dragSelect(page, 0.1, 0.4);
  await page.getByRole('button', { name: /Fade in/ }).click();
  await expect(page.getByText('Fade in aplicado a la selección')).toBeVisible();
  await page.getByRole('button', { name: 'Quitar selección' }).click();
  await page.getByRole('button', { name: /Normalizar/ }).click();
  await expect(page.getByText('Normalizar aplicado a la pista')).toBeVisible();

  // Exportar WAV: la mezcla dura lo mismo que el proyecto y está normalizada (≈ -1 dBFS, sin pasarse)
  const [wavDl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /WAV/ }).click()]);
  const wav = readFileSync((await wavDl.path())!);
  expect(wav.subarray(0, 4).toString()).toBe('RIFF');
  const info = wavInfo(wav);
  expect(info.seconds).toBeCloseTo(3, 1);
  expect(info.peak).toBeGreaterThan(0.85);
  expect(info.peak).toBeLessThan(0.95);

  // Exportar MP3
  const [mp3Dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /MP3/ }).click()]);
  const mp3 = readFileSync((await mp3Dl.path())!);
  expect(mp3.length).toBeGreaterThan(10_000);
  expect(mp3[0] === 0xff || mp3.subarray(0, 3).toString() === 'ID3').toBe(true);

  // Reproducir y pausar
  await page.getByRole('button', { name: /Reproducir/ }).click();
  await expect(page.getByRole('button', { name: /Pausa/ })).toBeVisible();
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: /Pausa/ }).click();

  // Recargar: el proyecto sigue ahí
  await page.waitForTimeout(1500); // autoguardado (800 ms)
  await page.reload();
  await expect(total(page)).toHaveText('0:03.00');
  expect(errors).toEqual([]);
});

test('multipista: agregar pista, mover y recortar clips, mezclador y exportar mezcla', async ({ page }) => {
  const errors = watchErrors(page);
  await importWav(page, 'musica.wav', makeWav(4, 44100, 2, 220, 0.5));
  await expect(total(page)).toHaveText('0:04.00');
  // Pista nueva en el cursor (0)
  await addTrack(page, 'voz.wav', makeWav(1, 44100, 2, 660, 0.5));
  await expect(page.getByText('Pista agregada')).toBeVisible();
  await expect(page.locator('.tl-head')).toHaveCount(2);
  await expect(page.locator('.mx-row:not(.master)')).toHaveCount(2);

  // Mantener presionado el clip de la pista 2 lo selecciona (sin moverlo)
  await page.getByRole('button', { name: 'Ver todo' }).click();
  const c = await at(page, 0.1, 1);
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.waitForTimeout(550);
  await page.mouse.up();
  await expect(page.getByRole('dialog', { name: 'Clip seleccionado' })).toContainText('1.00 s');
  // Arrastrar su borde derecho lo recorta (el clip dura 1 s de 4,08 s visibles)
  const edge = c.box.x + c.box.width * (1 / 4.08) - 2;
  await page.mouse.move(edge, c.y);
  await page.mouse.down();
  await page.mouse.move(edge - c.box.width * 0.06, c.y, { steps: 5 });
  await page.mouse.move(edge - c.box.width * 0.12, c.y, { steps: 5 });
  await page.mouse.up();
  await expect(footer(page)).toContainText('Recortar clip');
  await expect(page.getByRole('dialog', { name: 'Clip seleccionado' })).not.toContainText('1.00 s');
  await page.keyboard.press('Control+z'); // (el botón haría desplazar la página)
  await expect(page.getByRole('dialog', { name: 'Clip seleccionado' })).toContainText('1.00 s');

  // Con el clip seleccionado, arrastrarlo lo mueve
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x + c.box.width * 0.25, c.y, { steps: 6 });
  await page.mouse.move(c.x + c.box.width * 0.5, c.y, { steps: 6 });
  await page.mouse.up();
  await expect(footer(page)).toContainText('Mover clip');

  // Mover a la pista 1 más allá del final: el total crece
  const moved = await at(page, 0.6, 1);
  await page.mouse.move(moved.x, moved.y);
  await page.mouse.down();
  await page.mouse.move(moved.x + 40, moved.y - LANE_H, { steps: 6 });
  await page.mouse.move(moved.x + moved.box.width * 0.4, moved.y - LANE_H, { steps: 6 });
  await page.mouse.up();
  await expect(total(page)).not.toHaveText('0:04.00');
  // Ahora la pista 2 quedó vacía y la 1 tiene 2 clips; deshacer lo devuelve
  await page.getByRole('button', { name: /Deshacer/ }).click();
  await expect(total(page)).toHaveText('0:04.00');

  // Ganancia y fades del clip desde el panel
  await page.getByLabel('Fade in del clip').fill('24000');
  await page.getByLabel('Fade in del clip').blur();
  await expect(footer(page)).toContainText('Fade in del clip');
  await page.getByRole('button', { name: 'Cerrar panel del clip' }).click();
  await expect(page.getByRole('dialog', { name: 'Clip seleccionado' })).toHaveCount(0);

  // Mezclador: solo en la pista 2 a -6 dB → la mezcla exportada tiene pico ≈ 0,5 × 0,5
  await page.getByRole('button', { name: 'Solo voz' }).first().click();
  await expect(footer(page)).toContainText('Solo');
  await page.getByLabel('Volumen voz').fill('-6');
  await page.getByLabel('Volumen voz').blur();
  await expect(footer(page)).toContainText('Volumen de pista');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /WAV/ }).click()]);
  const info = wavInfo(readFileSync((await dl.path())!));
  expect(info.seconds).toBeCloseTo(4, 1);
  expect(info.peak).toBeGreaterThan(0.22);
  expect(info.peak).toBeLessThan(0.27);

  // Reproducir con el mezclador (medidores) y cambiar el paneo en vivo
  await page.getByRole('button', { name: /Reproducir/ }).click();
  await page.getByLabel('Paneo voz').fill('-0.5');
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: /Pausa/ }).click();

  await page.screenshot({ path: 'test-results/multipista.png', fullPage: true });

  // Recargar: 2 pistas, con su mezcla
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(page.locator('.tl-head')).toHaveCount(2);
  await expect(page.getByLabel('Volumen voz')).toHaveValue('-6');
  expect(errors).toEqual([]);
});

test('un proyecto de la fase 1 se abre como multipista sin perder nada', async ({ page }) => {
  const errors = watchErrors(page);
  await importWav(page, 'tono.wav', makeWav(2));
  await expect(total(page)).toHaveText('0:02.00');
  await page.waitForTimeout(1500);
  // Convertir lo guardado al formato v1 (una lista de segmentos), partido en dos
  await idb(
    page,
    `const p = await get('project');
     const c = p.tracks[0].clips[0];
     const mid = Math.floor((c.srcEnd - c.srcStart) / 2);
     await put('project', { version: 1, name: 'viejo', sampleRate: p.sampleRate, segments: [
       { id: 'a', sourceId: c.sourceId, start: c.srcStart, end: c.srcStart + mid },
       { id: 'b', sourceId: c.sourceId, start: c.srcStart + mid, end: c.srcEnd } ] });`,
  );
  await page.reload();
  await expect(page.getByText('Proyecto actualizado a multipista')).toBeVisible();
  await expect(total(page)).toHaveText('0:02.00');
  await expect(page.locator('.tl-head')).toHaveCount(1);
  await expect(page.getByLabel('Nombre del proyecto')).toHaveValue('viejo');
  // Se guardó ya migrado
  await page.waitForTimeout(500);
  expect(await idb<number>(page, `return (await get('project')).version;`)).toBe(2);
  expect(errors).toEqual([]);
});

test('proyecto guardado con otra frecuencia se re-muestrea al abrir', async ({ page }) => {
  const errors = watchErrors(page);
  await importWav(page, 'tono.wav', makeWav(2));
  await expect(total(page)).toHaveText('0:02.00');
  await page.waitForTimeout(1500);

  // Simular que el proyecto se guardó en otro dispositivo, a otra frecuencia
  const rates = await idb<{ now: number; other: number }>(
    page,
    `const doc = await get('project');
     const now = doc.sampleRate;
     const other = now === 48000 ? 44100 : 48000;
     doc.sampleRate = other;
     await put('project', doc);
     for (const t of doc.tracks) for (const c of t.clips) {
       const s = await get('src:' + c.sourceId);
       s.sampleRate = other;
       await put('src:' + c.sourceId, s);
     }
     return { now, other };`,
  );

  await page.reload();
  await expect(page.getByText(/Proyecto convertido de/)).toBeVisible();
  // Las muestras se interpretaron a la otra frecuencia: la duración cambia en la proporción esperada
  const expected = (2 * rates.now) / rates.other;
  const [m, s] = (await total(page).textContent())!.split(':').map(Number);
  expect(Math.abs(m * 60 + s - expected)).toBeLessThan(0.02);

  // Y se guardó convertido: al recargar otra vez ya no se re-muestrea
  await page.waitForTimeout(500);
  await page.reload();
  await expect(total(page)).toBeVisible();
  await expect(page.getByText(/Proyecto convertido de/)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('audio de 10 minutos: la interfaz no se congela', async ({ page }) => {
  const errors = watchErrors(page);
  // Medir tareas largas del hilo principal (bloqueos de la interfaz)
  await page.evaluate(() => {
    const w = window as any;
    w.__long = [];
    w.__from = 0;
    new PerformanceObserver((l) =>
      l.getEntries().forEach((e) => {
        if (e.startTime >= w.__from) w.__long.push(e.duration);
      }),
    ).observe({ type: 'longtask', buffered: true });
    // Playwright arma el archivo de prueba DENTRO de la página (≈2 s de bloqueo que no es de Onda):
    // solo cuentan las tareas que empiezan cuando la app recibe el archivo.
    document.addEventListener('change', () => (w.__from = performance.now()), true);
  });
  const maxLong = async () => Math.round(Math.max(0, ...(await page.evaluate(() => (window as any).__long as number[]))));
  const reset = () => page.evaluate(() => ((window as any).__long = []));
  await reset();

  await importWav(page, 'largo.wav', makeWav(600, 22050, 1, 220));
  await expect(page.getByText('Audio importado')).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(500); // dibujo inicial de la onda (caché de picos)
  const tImport = await maxLong();

  await reset();
  await page.getByRole('button', { name: /Fade out/ }).click();
  await expect(page.getByText('Fade out aplicado a la pista')).toBeVisible({ timeout: 60_000 });
  const tFx = await maxLong();

  await reset();
  const [dl] = await Promise.all([
    page.waitForEvent('download', { timeout: 90_000 }),
    page.getByRole('button', { name: /MP3/ }).click(),
  ]);
  expect((await dl.path()) && true).toBe(true);
  const tMp3 = await maxLong();

  await reset();
  await page.getByRole('button', { name: 'Ver todo' }).click();
  await page.getByRole('button', { name: 'Acercar' }).click();
  const tZoom = await maxLong();

  console.log(`Tareas más largas (ms) → importar: ${tImport}, fade: ${tFx}, MP3: ${tMp3}, zoom: ${tZoom}`);
  // El objetivo del plan es < 200 ms en acciones comunes (ver docs/REVISION_FASE2.md)
  expect(tImport).toBeLessThan(400);
  expect(tFx).toBeLessThan(400);
  expect(tMp3).toBeLessThan(400);
  expect(tZoom).toBeLessThan(200);
  expect(errors).toEqual([]);
});
