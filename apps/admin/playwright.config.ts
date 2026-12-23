import { defineConfig, devices } from '@playwright/test';

/**
 * Back-office (REC-015, REC-019, REC-022) : connexion, MFA obligatoire des rôles sensibles,
 * modération, tableau de bord. L'API doit avoir les données de démonstration (db:demo).
 */
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: 'http://localhost:3002', trace: 'off', locale: 'fr-FR', timezoneId: 'Africa/Ouagadougou' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
  ],
  webServer: [
    {
      command: `sh -c 'cd ../api && if [ -f .env ]; then set -a; . ./.env; set +a; fi; NODE_ENV=development node dist/main.js > /tmp/fasorent-api-admin-e2e.log 2>&1'`,
      url: 'http://localhost:3000/api/v1/health',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: 'pnpm start',
      url: 'http://localhost:3002/connexion',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
