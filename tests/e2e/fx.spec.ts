import { test, expect, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { RULER_H, LANE_H, footer, importWav, makeWav, onset, rms, toneFreq, total, watchErrors, wavSamples } from './helpers';

/** Exporta la mezcla en WAV y devuelve sus muestras. */
async function exportWav(page: Page) {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /WAV/ }).click()]);
  return wavSamples(readFileSync((await dl.path())!));
}

async function addEffect(page: Page, type: string, name: string, preset?: string) {
  await page.getByLabel('Agregar efecto').selectOption(type);
  await expect(footer(page)).toContainText(`Agregar ${name}`);
  if (preset) {
    await page.getByLabel(`Preset de ${name}`).selectOption(preset);
    await expect(footer(page)).toContainText(`Preset ${preset}`);
  }
}

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await page.evaluate(() => localStorage.setItem('onda.tutorial', '1'));
  await page.evaluate(() => indexedDB.deleteDatabase('keyval-store'));
  await page.reload();
});

test('efectos: filtro, omitir, reverb con cola y puerta de ruido (en lo exportado)', async ({ page }) => {
  const errors = watchErrors(page);
  // Tono agudo de 5 kHz, 1 s
  await importWav(page, 'agudo.wav', makeWav(1, 44100, 2, 5000, 0.5));
  await expect(total(page)).toHaveText('0:01.00');
  const dry = await exportWav(page);
  expect(rms(dry, 0.2, 0.8)).toBeGreaterThan(0.3);

  // Pasa bajos a 500 Hz: el tono de 5 kHz casi desaparece
  await addEffect(page, 'lowpass', 'Filtro pasa bajos', 'Bajo el agua');
  const filtered = await exportWav(page);
  expect(rms(filtered, 0.2, 0.8)).toBeLessThan(0.03);

  // Omitir el efecto: vuelve el tono
  await page.getByRole('button', { name: 'Omitir Filtro pasa bajos' }).click();
  await expect(footer(page)).toContainText('Omitir efecto');
  const bypassed = await exportWav(page);
  expect(rms(bypassed, 0.2, 0.8)).toBeGreaterThan(0.3);
  await page.getByRole('button', { name: 'Quitar Filtro pasa bajos' }).click();

  // Reverb catedral: la exportación incluye la cola (dura más que el proyecto)
  await addEffect(page, 'reverb', 'Reverb', 'Catedral');
  const wet = await exportWav(page);
  const seconds = wet.left.length / wet.sr;
  expect(seconds).toBeGreaterThan(1.5);
  expect(rms(wet, 1.2, 1.5)).toBeGreaterThan(0.005); // sigue sonando después del final del tono
  await page.getByRole('button', { name: 'Quitar Reverb' }).click();

  // Ajustar un parámetro con el deslizador entra al historial
  await addEffect(page, 'gate', 'Puerta de ruido', 'Voz');
  const exported = await exportWav(page);
  expect(rms(exported, 0.2, 0.8)).toBeGreaterThan(0.3); // tono fuerte: la puerta abre
  expect(errors).toEqual([]);
});

test('puerta de ruido: silencia un sonido débil', async ({ page }) => {
  const errors = watchErrors(page);
  // Tono a -54 dB (0,002): por debajo del umbral de -45 dB
  await importWav(page, 'ruido.wav', makeWav(1, 44100, 2, 300, 0.002));
  await addEffect(page, 'gate', 'Puerta de ruido', 'Voz');
  const out = await exportWav(page);
  expect(rms(out, 0.3, 0.9)).toBeLessThan(0.0002);
  expect(errors).toEqual([]);
});

test('tono +12 semitonos: dobla la frecuencia y queda sincronizado (latencia compensada)', async ({ page }) => {
  const errors = watchErrors(page);
  await importWav(page, 'la.wav', makeWav(2, 44100, 2, 440, 0.5));
  await addEffect(page, 'pitch', 'Tono (pitch)');
  const slider = page.getByLabel('Tono (pitch) Semitonos');
  // Deslizador 0..1000 lineal de -12 a +12 → +12 = 1000
  await slider.fill('1000');
  await slider.blur();
  await expect(footer(page)).toContainText('Tono (pitch): Semitonos');
  const out = await exportWav(page);
  expect(out.left.length / out.sr).toBeCloseTo(2, 1);
  const f = toneFreq(out, 0.5, 1.5);
  expect(f).toBeGreaterThan(820);
  expect(f).toBeLessThan(940);
  // Empieza a sonar casi al inicio: la latencia del algoritmo se descontó
  expect(onset(out)).toBeLessThan(0.08);
  // Reproducir con el efecto (worklet en el AudioContext) sin errores
  await page.getByRole('button', { name: /Reproducir/ }).click();
  await expect(page.getByRole('button', { name: /Pausa/ })).toBeVisible();
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: /Pausa/ }).click();
  expect(errors).toEqual([]);
});

test('tempo del clip: 200 % dura la mitad y conserva el tono', async ({ page }) => {
  const errors = watchErrors(page);
  await importWav(page, 'la.wav', makeWav(2, 44100, 2, 440, 0.5));
  await expect(total(page)).toHaveText('0:02.00');
  // Seleccionar el clip (mantener presionado) y cambiar el tempo
  const box = (await page.locator('.tl-lanes').boundingBox())!;
  const y = box.y + RULER_H + LANE_H / 2;
  await page.mouse.move(box.x + box.width * 0.3, y);
  await page.mouse.down();
  await page.waitForTimeout(550);
  await page.mouse.up();
  await page.getByLabel('Tempo del clip').fill('200');
  await page.getByRole('button', { name: /200 % ✓/ }).click();
  await expect(footer(page)).toContainText('Tempo 200 %');
  await expect(total(page)).toHaveText('0:01.00');
  const out = await exportWav(page);
  const f = toneFreq(out, 0.2, 0.8);
  expect(f).toBeGreaterThan(400);
  expect(f).toBeLessThan(480);
  expect(errors).toEqual([]);
});

test('automatización de volumen: dibujar una subida y borrar un punto', async ({ page }) => {
  const errors = watchErrors(page);
  await importWav(page, 'tono.wav', makeWav(2, 44100, 2, 440, 0.5));
  await page.getByRole('button', { name: 'Automatización tono' }).click();
  await expect(page.getByRole('toolbar', { name: 'Automatización' })).toBeVisible();
  const box = (await page.locator('.tl-lanes').boundingBox())!;
  const top = box.y + RULER_H;
  // Punto abajo al inicio (silencio) y arriba al final (0 dB o más)
  await page.mouse.click(box.x + box.width * 0.05, top + LANE_H - 9);
  await expect(footer(page)).toContainText('Agregar punto');
  await page.mouse.click(box.x + box.width * 0.9, top + 8 + Math.round((LANE_H - 17) * 0.08)); // mismo valor con cualquier altura
  const out = await exportWav(page);
  expect(rms(out, 0.15, 0.35)).toBeLessThan(0.05);
  expect(rms(out, 1.75, 1.95)).toBeGreaterThan(0.3);

  // Un punto de más y mantenerlo presionado lo borra (medir de nuevo: la barra de arriba puede cambiar de alto)
  await page.evaluate(() => window.scrollTo(0, 0)); // exportar desplazó la página
  const box2 = (await page.locator('.tl-lanes').boundingBox())!;
  const x = box2.x + box2.width * 0.5;
  const yMid = box2.y + RULER_H + LANE_H / 2;
  await page.mouse.click(x, yMid);
  await expect(page.getByLabel('Parámetro a automatizar')).toBeVisible();
  await page.mouse.move(x, yMid);
  await page.mouse.down();
  await page.waitForTimeout(550);
  await page.mouse.up();
  await expect(footer(page)).toContainText('Borrar punto');

  // Desactivar la curva: vuelve el volumen fijo
  await page.getByRole('toolbar', { name: 'Automatización' }).getByLabel('Activa').uncheck();
  const flat = await exportWav(page);
  expect(rms(flat, 0.15, 0.35)).toBeGreaterThan(0.3);
  await page.screenshot({ path: 'test-results/automatizacion.png', fullPage: true });
  expect(errors).toEqual([]);
});
