import { defineConfig } from '@playwright/test';

// Prueba de humo: compila la app, la sirve con `vite preview` y la usa como en un celular.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173/onda/',
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    acceptDownloads: true,
    // Sin esto Chromium no deja sonar Web Audio sin un gesto previo
    launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
  },
  webServer: {
    command: 'npm run build && npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173/onda/',
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
