import { test, expect, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { footer, importWav, makeWav, rms, total, watchErrors, wavSamples } from './helpers';

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

async function exportWav(page: Page) {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /WAV/ }).click()]);
  return wavSamples(readFileSync((await dl.path())!));
}

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await page.evaluate(() => localStorage.setItem('onda.tutorial', '1'));
  await page.evaluate(() => indexedDB.deleteDatabase('keyval-store'));
  await page.reload();
});

test('SFX: generar, agregar al cursor, biblioteca que sobrevive a "Nuevo"', async ({ page }) => {
  const errors = watchErrors(page);
  // Proyecto en silencio de 3 s (para oír solo el SFX)
  await importWav(page, 'silencio.wav', makeWav(3, 44100, 2, 440, 0));
  await page.getByRole('button', { name: 'Ver todo' }).click();
  // Cursor en 1 s: tocar la regla
  const box = (await page.locator('.tl-lanes').boundingBox())!;
  await page.mouse.click(box.x + (box.width * 1) / 3.06, box.y + 8);

  await page.getByRole('button', { name: 'Impacto', exact: true }).click();
  await page.getByRole('button', { name: /Al cursor/ }).click();
  await expect(footer(page)).toContainText('Agregar Impacto');
  await expect(page.locator('.tl-head', { hasText: 'SFX' })).toHaveCount(1);
  const out = await exportWav(page);
  expect(rms(out, 0.0, 0.9)).toBeLessThan(0.001); // antes del cursor, silencio
  expect(rms(out, 1.0, 1.4)).toBeGreaterThan(0.05); // el impacto suena en el cursor

  // Guardar en la biblioteca, buscar y agregar desde ahí (va a la misma pista SFX)
  await page.getByRole('button', { name: /Guardar/ }).first().click();
  await expect(page.getByText('Impacto guardado en la biblioteca')).toBeVisible();
  await page.getByRole('tab', { name: /Biblioteca \(1\)/ }).click();
  await page.getByLabel('Buscar en la biblioteca').fill('impac');
  await expect(page.locator('.lib-list li')).toHaveCount(1);
  await page.getByLabel('Buscar en la biblioteca').fill('xyz');
  await expect(page.locator('.lib-list li')).toHaveCount(0);
  await page.getByLabel('Buscar en la biblioteca').fill('');
  await page.getByLabel('Etiquetas de Impacto').fill('golpe, trailer');
  await page.getByLabel('Etiquetas de Impacto').blur();
  await page.getByLabel('Buscar en la biblioteca').fill('trailer');
  await expect(page.locator('.lib-list li')).toHaveCount(1);
  await page.getByRole('button', { name: 'Agregar Impacto al cursor' }).click();
  await expect(page.locator('.tl-head', { hasText: 'SFX' })).toHaveCount(1);

  // Importar un archivo a la biblioteca
  await page.getByTestId('lib-import').setInputFiles({ name: 'beep corto.wav', mimeType: 'audio/wav', buffer: makeWav(0.3) });
  await expect(page.getByText('1 SFX en la biblioteca')).toBeVisible();

  // "Nuevo" borra el proyecto pero no la biblioteca
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Nuevo' }).click();
  await page.getByRole('button', { name: 'Vacío' }).click();
  await importWav(page, 'otro.wav', makeWav(1));
  await expect(page.getByRole('tab', { name: /Biblioteca \(2\)/ })).toBeVisible();
  await page.getByRole('tab', { name: /Biblioteca/ }).click();
  await page.getByRole('button', { name: 'Agregar beep corto al cursor' }).click();
  await expect(footer(page)).toContainText('Agregar beep corto');
  expect(errors).toEqual([]);
});

test('marcadores: agregar, saltar, renombrar y recargar', async ({ page }) => {
  const errors = watchErrors(page);
  await importWav(page, 'tono.wav', makeWav(4));
  await page.getByRole('button', { name: 'Ver todo' }).click();
  const box = (await page.locator('.tl-lanes').boundingBox())!;
  const clickAt = (sec: number) => page.mouse.click(box.x + (box.width * sec) / 4.08, box.y + 8);
  await clickAt(1);
  await page.getByRole('button', { name: 'Agregar marcador' }).click();
  await clickAt(3);
  await page.keyboard.press('m');
  await expect(page.locator('summary', { hasText: 'Marcadores (2)' })).toBeVisible();
  await page.getByRole('button', { name: 'Inicio' }).click();
  await page.getByRole('button', { name: 'Marcador siguiente' }).click();
  await expect(page.locator('.info span', { hasText: 'Cursor' }).locator('b')).toHaveText(/0:01\.0\d/);
  await page.keyboard.press(']');
  await expect(page.locator('.info span', { hasText: 'Cursor' }).locator('b')).toHaveText(/0:03\.0\d/);
  await page.getByRole('button', { name: 'Marcador anterior' }).click();
  await expect(page.locator('.info span', { hasText: 'Cursor' }).locator('b')).toHaveText(/0:01\.0\d/);
  await page.locator('summary', { hasText: 'Marcadores' }).click();
  await page.getByLabel('Nombre del marcador').first().fill('Coro');
  await page.getByLabel('Nombre del marcador').first().blur();
  await expect(footer(page)).toContainText('Renombrar marcador');
  await page.waitForTimeout(1500);
  await page.reload();
  await page.locator('summary', { hasText: 'Marcadores (2)' }).click();
  await expect(page.getByLabel('Nombre del marcador').first()).toHaveValue('Coro');
  expect(errors).toEqual([]);
});

test('video de referencia: audio en una pista, sincronizado, y se conserva al recargar', async ({ page }) => {
  const errors = watchErrors(page);
  await page.getByRole('button', { name: /Empezar con un video/ }).waitFor();
  await page.getByTestId('video-in').setInputFiles(fixture('clip.webm'));
  await expect(page.getByText('Video importado con su audio en una pista nueva')).toBeVisible();
  await expect(page.locator('.tl-head', { hasText: 'clip (audio)' })).toHaveCount(1);
  await expect(total(page)).toHaveText(/0:02\.0\d/);
  const video = page.getByTestId('video');
  await expect(video).toBeVisible();
  // El audio del video suena (440 Hz) en lo exportado
  const out = await exportWav(page);
  expect(rms(out, 0.5, 1.5)).toBeGreaterThan(0.05);

  // Reproducir: el video avanza junto con el audio
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole('button', { name: /Reproducir/ }).click();
  await page.waitForTimeout(900);
  const t = await video.evaluate((v: HTMLVideoElement) => ({ t: v.currentTime, paused: v.paused }));
  expect(t.paused).toBe(false);
  expect(t.t).toBeGreaterThan(0.4);
  await page.getByRole('button', { name: /Pausa/ }).click();
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);

  // Detenido: el video muestra el cuadro del cursor
  await page.getByRole('button', { name: /Inicio/ }).click();
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeLessThan(0.05);

  await page.waitForTimeout(1500);
  await page.reload();
  await expect(page.getByTestId('video')).toBeVisible();
  await expect.poll(() => page.getByTestId('video').evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('respaldo .onda.zip: guardar, empezar de cero y abrirlo igual', async ({ page }) => {
  const errors = watchErrors(page);
  await importWav(page, 'tema.wav', makeWav(2, 44100, 2, 330, 0.5));
  await page.getByRole('button', { name: 'Agregar marcador' }).click();
  await page.getByLabel('Agregar efecto').selectOption('reverb');
  await page.getByTestId('video-in').setInputFiles(fixture('clip.webm'));
  await expect(page.getByText('Video importado con su audio en una pista nueva')).toBeVisible();
  const before = await exportWav(page);

  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Guardar respaldo/ }).click()]);
  expect(dl.suggestedFilename()).toBe('tema.onda.zip');
  const zipPath = (await dl.path())!;

  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Nuevo' }).click();
  await page.getByRole('button', { name: 'Vacío' }).click();
  await expect(page.getByText('Toca para importar audio o video')).toBeVisible();
  await page.getByTestId('backup-in').setInputFiles({ name: 'tema.onda.zip', mimeType: 'application/zip', buffer: readFileSync(zipPath) });
  await expect(page.getByText('Respaldo "tema" abierto')).toBeVisible();
  await expect(page.locator('.tl-head')).toHaveCount(2);
  await expect(page.locator('summary', { hasText: 'Marcadores (1)' })).toBeVisible();
  await expect(page.getByTestId('video')).toBeVisible();
  await expect(page.locator('.fx-card', { hasText: 'Reverb' })).toHaveCount(1);
  const after = await exportWav(page);
  expect(after.left.length).toBe(before.left.length);
  expect(Math.abs(rms(after, 0, 2) - rms(before, 0, 2))).toBeLessThan(0.002);
  expect(errors).toEqual([]);
});

test('abrir un zip que no es de Onda muestra un error claro', async ({ page }) => {
  await page.getByTestId('backup-in').setInputFiles({ name: 'x.zip', mimeType: 'application/zip', buffer: Buffer.from('no es zip') });
  await expect(page.locator('.toast')).toHaveText('Este archivo no es un respaldo de Onda (.onda.zip)');
});
