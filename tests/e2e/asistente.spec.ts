import { test, expect } from '@playwright/test';
import { addTrack, footer, idb, importWav, makeWav, watchErrors } from './helpers';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': '*', 'Access-Control-Allow-Headers': '*' };

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await page.evaluate(() => localStorage.setItem('onda.tutorial', '1'));
  await page.evaluate(() => indexedDB.deleteDatabase('keyval-store'));
  await page.reload();
});

test('asistente: una orden en español ajusta el proyecto en un paso de deshacer', async ({ page }) => {
  const errors = watchErrors(page);
  let pedido: { texto: string; contexto: { pistas: { nombre: string }[] } } | null = null;
  await page.route('http://127.0.0.1:8765/**', async (route) => {
    const req = route.request();
    const ruta = new URL(req.url()).pathname;
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b), headers: cors });
    if (ruta === '/salud')
      return json({ app: 'onda-estacion', version: '0.2.0', gpu: { cuda: true }, modelos: [], modos: [], salida: '', ytdlp: '', ocupada: false, asistente: { disponible: true, modelo: 'qwen2.5:3b' } });
    if (ruta === '/asistente') {
      pedido = JSON.parse(req.postData()!);
      return json({
        respuesta: 'Dejo la voz clara, bajo la música y lo preparo para TikTok.',
        acciones: [
          { tipo: 'efecto', pista: 'voz', efecto: 'eq3', preset: 'Voz clara' },
          { tipo: 'volumen', pista: 'la música', valor: -6, relativo: true },
          { tipo: 'destino', red: 'tiktok' },
          { tipo: 'volumen', pista: 'guitarra', valor: 3 },
        ],
      });
    }
    return route.fulfill({ status: 404, headers: cors });
  });

  await importWav(page, 'música.wav', makeWav(3, 44100, 2, 220, 0.4));
  await addTrack(page, 'voz.wav', makeWav(2, 44100, 2, 600, 0.3));
  await page.locator('summary', { hasText: 'Asistente de IA' }).click();
  await expect(page.getByText('Listo · qwen2.5:3b en tu PC')).toBeVisible();
  await page.getByLabel('Orden para el asistente').fill('que la voz suene clara, baja la música y déjalo para TikTok');
  await page.getByRole('button', { name: 'Enviar' }).click();

  await expect(page.locator('.ia-chat')).toContainText('Dejo la voz clara');
  await expect(page.locator('.ia-hecho')).toHaveCount(3);
  await expect(page.locator('.ia-error')).toHaveText('⚠ No encontré la pista "guitarra"');
  expect(pedido!.contexto.pistas.map((p) => p.nombre)).toEqual(['música', 'voz']);
  await expect(footer(page)).toContainText('Asistente');

  await page.waitForTimeout(1200);
  const leer = () =>
    idb<{ gains: number[]; fx: string[][]; social: string | undefined }>(
      page,
      `const p = await get('project'); return { gains: p.tracks.map((t) => t.gain), fx: p.tracks.map((t) => t.effects.map((e) => e.type)), social: p.social };`,
    );
  await expect.poll(async () => (await leer()).social).toBe('tiktok');
  expect(await leer()).toEqual({ gains: [-6, 0], fx: [[], ['eq3']], social: 'tiktok' });

  // Un solo Deshacer revierte todo lo que hizo el asistente
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await leer()).social ?? 'none').toBe('none');
  expect((await leer()).gains).toEqual([0, 0]);
  expect(errors).toEqual([]);
});

test('asistente sin Estación: explica qué abrir', async ({ page }) => {
  await page.route('http://127.0.0.1:8765/**', (route) => route.abort('connectionrefused'));
  await page.locator('summary', { hasText: 'Asistente de IA' }).click();
  await expect(page.getByText(/iniciar_estacion\.bat/)).toBeVisible();
  await expect(page.getByLabel('Orden para el asistente')).toBeDisabled();
});
