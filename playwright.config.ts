import fs from 'node:fs';
import { defineConfig } from '@playwright/test';

const systemChrome = '/usr/bin/google-chrome';
const executablePath = fs.existsSync(systemChrome) ? systemChrome : undefined;

export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:3100',
    headless: true,
    launchOptions: {
      executablePath,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    },
  },
  webServer: {
    command:
      'rm -rf /tmp/wt-e2e.sqlite /tmp/wt-e2e.sqlite-shm /tmp/wt-e2e.sqlite-wal /tmp/wt-e2e-stickers && SQLITE_PATH=/tmp/wt-e2e.sqlite STICKERS_DIR=/tmp/wt-e2e-stickers HOST=127.0.0.1 PORT=3100 node apps/server/dist/index.js',
    url: 'http://127.0.0.1:3100/api/health',
    reuseExistingServer: false,
    timeout: 15_000,
  },
});
