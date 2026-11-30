import { test, expect, Page, Route } from '@playwright/test';
import { LANE_H, RULER_H, footer, importWav, makeWav, watchErrors } from './helpers';

const ESTACION = 'http://127.0.0.1:8765';

const SALUD = {
  app: 'onda-estacion',
  version: '0.1.0',
  gpu: { cuda: true, nombre: 'NVIDIA GeForce RTX 2050', vram_gb: 4 },
  modelos: ['htdemucs.yaml'],
  modos: [
    { id: 'rapido4', nombre: '4 stems (rápido)', descripcion: 'Voz, batería, bajo y otros' },
    { id: 'seis', nombre: '6 stems', descripcion: 'Suma guitarra y piano' },
  ],
  salida: 'C:\\Users\\benja\\OneDrive\\Onda Estación',
  ytdlp: '2026.11.23',
  ocupada: false,
};

const trabajo = (id: string, estado: string, extra: object = {}) => ({
  id,
  tipo: 'separar',
  descripcion: '',
  estado,
  progreso: estado === 'listo' ? 1 : 0.5,
  mensaje: estado === 'listo' ? 'Listo' : 'Separando… ~10 s',
  resultado: null,
  error: null,
  posicion: null,
  ...extra,
});

const json = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body), headers: { 'Access-Control-Allow-Origin': '*' } });

/** Estación simulada: responde como la real (FastAPI), sin GPU. */
async function estacionFalsa(page: Page) {
  const pedidos: { metodo: string; ruta: string; cuerpo: Buffer | null }[] = [];
  const consultas = new Map<string, number>();
  await page.route(`${ESTACION}/**`, async (route) => {
    const req = route.request();
    const ruta = new URL(req.url()).pathname;
    pedidos.push({ metodo: req.method(), ruta, cuerpo: req.postDataBuffer() });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': '*', 'Access-Control-Allow-Headers': '*' } });
    if (ruta === '/salud') return json(route, SALUD);
    if (ruta === '/trabajos/descargar') return json(route, trabajo('d1', 'en_cola', { tipo: 'descargar', posicion: 0 }));
    if (ruta === '/trabajos/separar') return json(route, trabajo('s1', 'en_cola', { posicion: 0 }));
    if (ruta.startsWith('/trabajos/')) {
      const id = ruta.split('/')[2];
      const n = (consultas.get(id) ?? 0) + 1;
      consultas.set(id, n);
      if (n < 2) return json(route, trabajo(id, 'trabajando'));
      if (id === 'd1')
        return json(route, trabajo(id, 'listo', { resultado: { titulo: 'Canción de prueba', duracion: 2, miniatura: null, archivo: 'f-dl', carpeta: null } }));
      return json(
        route,
        trabajo(id, 'listo', {
          resultado: {
            nombre: 'base',
            modo: 'rapido4',
            desde_cache: false,
            stems: ['Voz', 'Batería', 'Bajo', 'Otros'].map((nombre, i) => ({ nombre, archivo: `f-${i}` })),
            carpeta: null,
          },
        }),
      );
    }
    if (ruta.startsWith('/archivos/')) {
      return route.fulfill({ status: 200, contentType: 'audio/wav', body: makeWav(2, 44100, 2, 220 + ruta.length * 10, 0.3), headers: { 'Access-Control-Allow-Origin': '*' } });
    }
    return route.fulfill({ status: 404 });
  });
  return pedidos;
}

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await page.evaluate(() => localStorage.setItem('onda.tutorial', '1'));
  await page.evaluate(() => indexedDB.deleteDatabase('keyval-store'));
  await page.reload();
});

test('Estación: descargar un link y separar el clip en stems', async ({ page }) => {
  const errors = watchErrors(page);
  const pedidos = await estacionFalsa(page);
  await importWav(page, 'base.wav', makeWav(2));
  await page.locator('summary', { hasText: 'Estación PC' }).click();
  await expect(page.getByText(/Conectada · NVIDIA GeForce RTX 2050 \(4 GB\)/)).toBeVisible();

  // Descargar
  await page.getByLabel('Link para descargar').fill('https://www.youtube.com/watch?v=abc');
  await page.getByRole('button', { name: 'Descargar', exact: true }).click();
  await expect(page.getByText('"Canción de prueba" en una pista nueva')).toBeVisible();
  await expect(page.locator('.tl-head', { hasText: 'Canción de prueba' })).toHaveCount(1);
  const pedidoDl = pedidos.find((p) => p.ruta === '/trabajos/descargar')!;
  expect(JSON.parse(pedidoDl.cuerpo!.toString())).toEqual({ url: 'https://www.youtube.com/watch?v=abc' });

  // Elegir el clip de la primera pista y separarlo
  await page.evaluate(() => window.scrollTo(0, 0));
  const box = (await page.locator('.tl-lanes').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.2, box.y + RULER_H + LANE_H / 2);
  await page.mouse.down();
  await page.waitForTimeout(550);
  await page.mouse.up();
  await page.getByRole('button', { name: 'Cerrar panel del clip' }).click(); // el clip sigue elegido? no: se cierra
  await page.mouse.move(box.x + box.width * 0.2, box.y + RULER_H + LANE_H / 2);
  await page.mouse.down();
  await page.waitForTimeout(550);
  await page.mouse.up();
  await page.getByLabel('Modo de separación').selectOption('rapido4');
  await page.getByRole('button', { name: 'Separar clip' }).click();
  await expect(page.getByText(/4 stems\. La pista original quedó silenciada/)).toBeVisible();
  await expect(footer(page)).toContainText('Separar en stems');

  // Lo enviado: WAV de 32 bits flotante (sin pérdida) con el modo
  const pedidoSep = pedidos.find((p) => p.ruta === '/trabajos/separar')!;
  const cuerpo = pedidoSep.cuerpo!.toString('latin1');
  expect(cuerpo).toContain('name="modo"');
  expect(cuerpo).toContain('rapido4');
  const riff = pedidoSep.cuerpo!.indexOf('RIFF');
  expect(riff).toBeGreaterThan(0);
  expect(pedidoSep.cuerpo!.readUInt16LE(riff + 20)).toBe(3); // IEEE float

  // 4 pistas stem agrupadas, debajo de la original, que quedó en mute
  const heads = page.locator('.tl-head');
  await expect(heads).toHaveCount(6);
  await expect(heads.nth(0).getByRole('button', { name: /Silenciar base/ })).toHaveAttribute('aria-pressed', 'true');
  for (const [i, n] of ['Voz', 'Batería', 'Bajo', 'Otros'].entries()) {
    await expect(heads.nth(1 + i)).toContainText(n);
    await expect(heads.nth(1 + i).locator('.tl-group')).toHaveText('base');
  }
  // Pestañas: cada stem se ve solo y más grande; "Todas" vuelve
  const tabs = page.getByRole('tablist', { name: 'Stems' });
  await expect(tabs.getByRole('tab')).toHaveText(['Todas', 'Voz', 'Batería', 'Bajo', 'Otros']);
  const alto = async () => (await page.locator('.tl-lanes').boundingBox())!.height;
  const altoTodas = await alto();
  await tabs.getByRole('tab', { name: 'Batería' }).click();
  await expect(heads).toHaveCount(1);
  await expect(heads.first()).toContainText('Batería');
  expect(await heads.first().evaluate((e) => e.getBoundingClientRect().height)).toBeGreaterThanOrEqual(240);
  await tabs.getByRole('tab', { name: 'Todas' }).click();
  await expect(heads).toHaveCount(6);
  expect(await alto()).toBeCloseTo(altoTodas, 0);
  // Altura de pistas: Grande → Enorme (se recuerda)
  await page.getByRole('button', { name: 'Altura de las pistas' }).click();
  await expect(page.getByRole('button', { name: 'Altura de las pistas' })).toContainText('Enorme');
  expect(await heads.first().evaluate((e) => e.getBoundingClientRect().height)).toBe(200);
  expect(await page.evaluate(() => localStorage.getItem('onda.altura'))).toBe('200');
  await page.getByRole('button', { name: 'Altura de las pistas' }).click();
  await page.getByRole('button', { name: 'Altura de las pistas' }).click();
  await expect(page.getByRole('button', { name: 'Altura de las pistas' })).toContainText('Grande');

  // Deshacer quita los stems y quita el mute
  await page.keyboard.press('Control+z');
  await expect(heads).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('Estación no conectada: explica cómo iniciarla; los stems se pueden importar de Archivos', async ({ page }) => {
  await page.route(`${ESTACION}/**`, (route) => route.abort('connectionrefused'));
  await importWav(page, 'base.wav', makeWav(1));
  await page.locator('summary', { hasText: 'Estación PC' }).click();
  await expect(page.getByText('○ Estación no conectada')).toBeVisible();
  await expect(page.getByText(/iniciar_estacion\.bat/)).toBeVisible();

  await page.getByTestId('stems-in').setInputFiles([
    { name: 'Tema - Voz.wav', mimeType: 'audio/wav', buffer: makeWav(1) },
    { name: 'Tema - Bajo.wav', mimeType: 'audio/wav', buffer: makeWav(1, 44100, 2, 110) },
  ]);
  await expect(page.getByText('2 stems importados')).toBeVisible();
  const heads = page.locator('.tl-head');
  await expect(heads).toHaveCount(3);
  await expect(heads.nth(1).locator('.tl-group')).toHaveText('Tema');
  await expect(heads.nth(1)).toContainText('Voz');
  await expect(heads.nth(2)).toContainText('Bajo');
});
