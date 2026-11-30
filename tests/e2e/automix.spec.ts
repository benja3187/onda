import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { clickTrack } from '../../src/automix/synth';
import { footer, idb, watchErrors, wavSamples } from './helpers';

const SR = 44100;

/** WAV 16-bit a partir de canales Float32. */
function toWav(ch: Float32Array[], sr: number): Buffer {
  const n = ch[0].length;
  const b = Buffer.alloc(44 + n * 4);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + n * 4, 4);
  b.write('WAVE', 8);
  b.write('fmt ', 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(2, 22);
  b.writeUInt32LE(sr, 24);
  b.writeUInt32LE(sr * 4, 28);
  b.writeUInt16LE(4, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 2; c++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(ch[c][i] * 32767))), 44 + i * 4 + c * 2);
  }
  return b;
}

/** Instantes (s) de los ataques: subidas bruscas de energía en ventanas de 2 ms. */
function onsets(s: { sr: number; left: Float32Array }, a: number, b: number): number[] {
  const H = Math.round(s.sr * 0.002);
  const out: number[] = [];
  let prev = 0;
  let last = -1;
  for (let i = Math.floor(a * s.sr); i + H < Math.min(s.left.length, b * s.sr); i += H) {
    let e = 0;
    for (let j = 0; j < H; j++) e = Math.max(e, Math.abs(s.left[i + j]));
    if (e > 0.4 && e > prev * 2.5 && i / s.sr - last > 0.012) {
      out.push(i / s.sr);
      last = i / s.sr;
    }
    prev = Math.max(e, prev * 0.9);
  }
  return out;
}

test('automix de 5 canciones: análisis, mix en < 30 s y transiciones en el beat', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = watchErrors(page);
  await page.goto('./');
  await page.evaluate(() => localStorage.setItem('onda.tutorial', '1'));
  await page.evaluate(() => indexedDB.deleteDatabase('keyval-store'));
  await page.reload();

  const temas = [
    { name: 'uno', bpm: 120, chord: [220, 261.63, 329.63] }, // La menor
    { name: 'dos', bpm: 123, chord: [261.63, 329.63, 392] }, // Do mayor (relativa)
    { name: 'tres', bpm: 117, chord: [329.63, 392, 493.88] }, // Mi menor (9A)
    { name: 'cuatro', bpm: 121, chord: [196, 246.94, 293.66] }, // Sol mayor (9B)
    { name: 'cinco', bpm: 119, chord: [220, 261.63, 329.63] },
  ];
  const files = temas.map((t, i) => ({
    name: `${t.name}.wav`,
    mimeType: 'audio/wav',
    buffer: toWav(clickTrack({ bpm: t.bpm, seconds: 40, sampleRate: SR, offset: 0.2 + i * 0.13, chord: t.chord }), SR),
  }));

  await page.locator('summary', { hasText: 'Automix' }).click();
  await page.getByTestId('automix-in').setInputFiles(files);
  for (const t of temas) {
    await expect(page.locator('.am-list li', { hasText: t.name })).toContainText(/BPM/, { timeout: 60_000 });
    const info = await page.locator('.am-list li', { hasText: t.name }).locator('.am-info').textContent();
    const bpm = Number(/([\d.]+) BPM/.exec(info!)![1]);
    expect(Math.abs(bpm - t.bpm), `${t.name}: ${info}`).toBeLessThan(0.3);
  }

  await page.getByLabel('Estilo de transición').selectOption('crossfade');
  await page.getByRole('button', { name: 'Crear mix' }).click();
  const toast = page.locator('.toast', { hasText: 'Mix de 5 canciones' });
  await expect(toast).toBeVisible({ timeout: 120_000 });
  const secs = Number(/en ([\d.]+) s/.exec((await toast.textContent())!)![1]);
  console.log(`Mix generado en ${secs} s`);
  expect(secs).toBeLessThan(30);
  await expect(footer(page)).toContainText('Automix');
  await expect(page.locator('.tl-head')).toHaveCount(2);
  await expect(page.locator('.am-trans li')).toHaveCount(4);

  // Exportar y comprobar que en cada transición los golpes de A y B coinciden (sin "flams")
  await page.waitForTimeout(1200);
  const marks = await idb<{ sr: number; pos: number[] }>(
    page,
    `const p = await get('project'); return { sr: p.sampleRate, pos: p.markers.map((m) => m.position) };`,
  );
  expect(marks.pos).toHaveLength(4);
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.getByRole('button', { name: /WAV/ }).click()]);
  const mix = wavSamples(readFileSync((await dl.path())!));
  for (const p of marks.pos) {
    const t0 = p / marks.sr;
    // Toda la transición (golpes fuertes: bombos y clics por sobre los acordes)
    const on = onsets(mix, t0, t0 + 16);
    if (process.env.DEBUG_ONSETS) console.log(`t0=${t0.toFixed(3)} onsets=${on.map((x) => x.toFixed(3)).join(' ')}`);
    expect(on.length, `ataques cerca de ${t0.toFixed(2)} s`).toBeGreaterThan(6);
    // Hay golpe en cada beat: si A y B estuvieran desalineados aparecerían golpes dobles
    // ("flams") y separaciones distintas de un beat (0,5 s a 120 BPM)
    for (let i = 1; i < on.length; i++) {
      const beats = (on[i] - on[i - 1]) / 0.5; // puede saltarse un golpe débil, pero nunca quedar entre beats
      expect(Math.abs(beats - Math.round(beats)) * 0.5, `golpe fuera de la grilla en ${on[i].toFixed(3)} s`).toBeLessThan(0.015);
      expect(Math.round(beats)).toBeGreaterThanOrEqual(1);
    }
  }

  // Cambiar el estilo de una transición la regenera
  await page.getByLabel('Estilo de la transición 2').selectOption('echo');
  await expect(page.locator('.toast', { hasText: 'Mix de 5 canciones' })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByLabel('Estilo de la transición 2')).toHaveValue('echo');
  expect(errors).toEqual([]);
});
