import { test, expect, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

/** WAV PCM 16-bit con un tono, generado aquí mismo (no hace falta un archivo de prueba). */
function makeWav(seconds: number, sampleRate = 44100, channels = 2, freq = 440): Buffer {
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
    const v = Math.round(Math.sin((2 * Math.PI * freq * i) / sampleRate) * 0.5 * 0x7fff);
    for (let c = 0; c < channels; c++, o += 2) b.writeInt16LE(v, o);
  }
  return b;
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

const total = (page: Page) => page.locator('.info span', { hasText: 'Total' }).locator('b');

async function importWav(page: Page, name: string, wav: Buffer) {
  await page.locator('input[type=file]').first().setInputFiles({ name, mimeType: 'audio/wav', buffer: wav });
}

async function dragSelect(page: Page, fromFrac: number, toFrac: number) {
  const box = (await page.locator('.wave').boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * fromFrac, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * ((fromFrac + toFrac) / 2), y, { steps: 4 });
  await page.mouse.move(box.x + box.width * toFrac, y, { steps: 4 });
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  // Empezar siempre sin proyecto guardado
  await page.goto('./');
  await page.evaluate(() => indexedDB.deleteDatabase('keyval-store'));
  await page.reload();
});

test('importar, editar, procesar, exportar, reproducir y recargar', async ({ page }) => {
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

  // Procesar una selección y luego todo
  await dragSelect(page, 0.1, 0.4);
  await page.getByRole('button', { name: /Fade in/ }).click();
  await expect(page.getByText('Fade in aplicado a la selección')).toBeVisible();
  await page.getByRole('button', { name: 'Quitar selección' }).click();
  await page.getByRole('button', { name: /Normalizar/ }).click();
  await expect(page.getByText('Normalizar aplicado a todo')).toBeVisible();

  // Exportar WAV
  const [wavDl] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /WAV/ }).click(),
  ]);
  const wav = readFileSync((await wavDl.path())!);
  expect(wav.subarray(0, 4).toString()).toBe('RIFF');
  expect(wav.length).toBeGreaterThan(44 + 2 * 2 * 44100 * 2);

  // Exportar MP3
  const [mp3Dl] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /MP3/ }).click(),
  ]);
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

test('proyecto guardado con otra frecuencia se re-muestrea al abrir', async ({ page }) => {
  const errors = watchErrors(page);
  await importWav(page, 'tono.wav', makeWav(2));
  await expect(total(page)).toHaveText('0:02.00');
  await page.waitForTimeout(1500);

  // Simular que el proyecto se guardó en otro dispositivo, a otra frecuencia
  const rates = await page.evaluate(async () => {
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
    const doc = await get('project');
    const now = doc.sampleRate;
    const other = now === 48000 ? 44100 : 48000;
    doc.sampleRate = other;
    await put('project', doc);
    for (const id of new Set<string>(doc.segments.map((s: any) => s.sourceId))) {
      const s = await get(`src:${id}`);
      s.sampleRate = other;
      await put(`src:${id}`, s);
    }
    return { now, other };
  });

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
  await expect(page.getByText('Fade out aplicado a todo')).toBeVisible({ timeout: 60_000 });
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
  // El objetivo del plan es < 200 ms en acciones comunes (ver docs/REVISION_FASE1.md)
  expect(tImport).toBeLessThan(400);
  expect(tFx).toBeLessThan(400);
  expect(tMp3).toBeLessThan(400);
  expect(tZoom).toBeLessThan(200);
  expect(errors).toEqual([]);
});
