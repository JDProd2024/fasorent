import { defineConfig, devices } from '@playwright/test';

/**
 * REC-022 : parcours du site sur mobile (Pixel 7) et sur ordinateur.
 * L'API et le site sont lancés par Playwright, sur une base dotée des données de démonstration
 * (pnpm --filter @fasorent/api db:demo). Les codes SMS sont lus dans le journal de l'API.
 */
const API_LOG = process.env.API_LOG ?? '/tmp/fasorent-api-e2e.log';
process.env.API_LOG = API_LOG;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: 'http://localhost:3001', trace: 'off', locale: 'fr-FR', timezoneId: 'Africa/Ouagadougou' },
  projects: [
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
  ],
  webServer: [
    {
      command: `sh -c 'cd ../api && if [ -f .env ]; then set -a; . ./.env; set +a; fi; NODE_ENV=development node dist/main.js > ${API_LOG} 2>&1'`,
      url: 'http://localhost:3000/api/v1/health',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: 'pnpm start',
      url: 'http://localhost:3001',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
