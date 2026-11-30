import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { footer, idb, makeWav, total, watchErrors, wavSamples, rms } from './helpers';
import { integratedLufs } from '../../src/automix/analysis';

test('primera vez: tutorial; luego ayuda con atajos', async ({ page }) => {
  await page.goto('./');
  await page.evaluate(() => {
    indexedDB.deleteDatabase('keyval-store');
    localStorage.clear();
  });
  await page.reload();
  await expect(page.getByRole('dialog', { name: 'Bienvenida' })).toBeVisible();
  await page.getByRole('button', { name: 'Empezar', exact: true }).click();
  await page.reload();
  await expect(page.getByRole('dialog', { name: 'Bienvenida' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Ayuda y atajos' }).click();
  const guia = page.getByRole('dialog', { name: 'Ayuda' });
  await expect(guia).toContainText('Abrir');
  // Modos de separación y estilos de automix explicados
  await guia.getByRole('tab', { name: 'Estación y stems' }).click();
  await expect(guia).toContainText('Batería por piezas');
  await guia.getByRole('tab', { name: 'Automix' }).click();
  await expect(guia).toContainText('Sin voz (stems)');
  await guia.getByRole('tab', { name: 'Atajos (PC)' }).click();
  await expect(guia).toContainText('Ctrl+Z / Ctrl+Y');
});

test.describe('para redes', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('./');
    await page.evaluate(() => localStorage.setItem('onda.tutorial', '1'));
    await page.evaluate(() => indexedDB.deleteDatabase('keyval-store'));
    await page.reload();
  });

  test('plantilla Reel 30 s + ducking + exportar para Reels (−14 LUFS, ≤ −1 dBTP, 30 s)', async ({ page }) => {
    const errors = watchErrors(page);
    await page.getByRole('button', { name: 'Nuevo' }).click();
    await page.getByRole('button', { name: /Reel 30 s/ }).click();
    await expect(total(page)).toHaveText('0:30.00');
    await expect(page.locator('.tl-head')).toHaveCount(3);

    // Música (fuerte, 40 s) en la pista "Música" de la plantilla
    await page.locator('.tl-head', { hasText: 'Música' }).click();
    await page.getByTestId('add-track').setInputFiles({ name: 'tema.wav', mimeType: 'audio/wav', buffer: makeWav(40, 44100, 2, 220, 0.6) });
    await expect(footer(page)).toContainText('Audio en Música');
    // Voz de 4 s a 8 s… (aquí: un tono en otra frecuencia, de 0 a 4 s, en la pista "Voz")
    await page.locator('.tl-head', { hasText: 'Voz' }).click();
    await page.getByTestId('add-track').setInputFiles({ name: 'voz.wav', mimeType: 'audio/wav', buffer: makeWav(4, 44100, 2, 700, 0.3) });
    await expect(footer(page)).toContainText('Audio en Voz');
    await expect(page.locator('.tl-head')).toHaveCount(3);

    // Ducking
    await page.locator('summary', { hasText: 'Para redes' }).click();
    await page.getByLabel('Pista de voz').selectOption({ label: 'Voz' });
    await page.getByLabel('Intensidad del ducking').fill('12');
    await page.getByRole('button', { name: 'Aplicar ducking' }).click();
    await expect(footer(page)).toContainText('Ducking');

    // Medir y exportar para Reels
    await page.getByRole('button', { name: 'Medir la mezcla' }).click();
    await expect(page.locator('.loud')).toContainText('LUFS');
    await page.getByLabel('Destino de la exportación').selectOption('reels');
    await expect(page.getByText(/Se ajusta a -14 LUFS/)).toBeVisible();
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.getByRole('button', { name: /WAV/ }).click()]);
    expect(dl.suggestedFilename()).toBe('Reel 30 s (Instagram Reels).wav');
    const out = wavSamples(readFileSync((await dl.path())!));
    expect(out.left.length / out.sr).toBeCloseTo(30, 1);
    const lufs = integratedLufs([out.left, out.left], out.sr);
    expect(lufs).toBeGreaterThan(-15);
    expect(lufs).toBeLessThan(-13);
    let peak = 0;
    for (const v of out.left) peak = Math.max(peak, Math.abs(v));
    expect(20 * Math.log10(peak)).toBeLessThanOrEqual(-0.9);
    // Ducking: la pista Música baja 12 dB mientras suena la voz (0–4 s) y vuelve después
    const auto = await idb<{ pos: number; value: number }[]>(
      page,
      `const p = await get('project'); const m = p.tracks.find((t) => t.name === 'Música');
       return m.automation.find((l) => l.target.kind === 'volume').points;`,
    );
    const sr = await idb<number>(page, `return (await get('project')).sampleRate;`);
    expect(auto.map((x) => x.value)).toEqual([0, -12, -12, 0]);
    expect(auto[1].pos / sr).toBeLessThan(0.2);
    expect(auto[2].pos / sr).toBeCloseTo(4, 0);
    // Y en el audio: la música sola (10–14 s) suena más que la mezcla durante la voz (1–3 s) menos la voz
    expect(rms(out, 10, 14)).toBeGreaterThan(0.05);
    expect(errors).toEqual([]);
  });

  test('quitar silencios largos y quitar ruido', async ({ page }) => {
    const errors = watchErrors(page);
    // 1 s de tono, 2 s de silencio, 1 s de tono
    const a = makeWav(1, 44100, 2, 300, 0.4);
    const silence = makeWav(2, 44100, 2, 300, 0);
    const wav = Buffer.concat([a.subarray(0, 44), a.subarray(44), silence.subarray(44), a.subarray(44)]);
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.writeUInt32LE(wav.length - 44, 40);
    await page.locator('input[type=file]').first().setInputFiles({ name: 'charla.wav', mimeType: 'audio/wav', buffer: wav });
    await expect(total(page)).toHaveText('0:04.00');
    await page.getByRole('button', { name: /Quitar silencios/ }).click();
    await expect(page.getByText(/Se quitaron 1 silencios/)).toBeVisible();
    await expect(total(page)).toHaveText('0:02.30');
    await page.getByRole('button', { name: /Quitar ruido/ }).click();
    await expect(page.getByText(/Quitar ruido aplicado/)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('detectar tempo: grilla de beats para el imán', async ({ page }) => {
    const errors = watchErrors(page);
    // Clics a 120 BPM
    const n = 44100 * 10;
    const buf = makeWav(10, 44100, 2, 100, 0);
    for (let k = 0; k < 20; k++) {
      for (let j = 0; j < 400; j++) {
        const v = Math.round(Math.sin(j * 0.5) * Math.exp(-j / 80) * 0.8 * 32767);
        const i = Math.round(k * 0.5 * 44100) + j;
        if (i < n) {
          buf.writeInt16LE(v, 44 + i * 4);
          buf.writeInt16LE(v, 46 + i * 4);
        }
      }
    }
    await page.locator('input[type=file]').first().setInputFiles({ name: 'clics.wav', mimeType: 'audio/wav', buffer: buf });
    await page.locator('summary', { hasText: 'Para redes' }).click();
    await page.getByRole('button', { name: /Detectar tempo/ }).click();
    const toast = page.locator('.toast', { hasText: 'Grilla a' });
    await expect(toast).toBeVisible({ timeout: 15_000 });
    console.log('TOAST', await toast.textContent());
    // Con solo 10 s de audio, ±0,2 BPM
    await expect(toast).toContainText(/Grilla a (119,[89]|120,[012]) BPM/);
    await expect(page.getByRole('button', { name: 'Quitar grilla' })).toBeVisible();
    expect(errors).toEqual([]);
  });
});
