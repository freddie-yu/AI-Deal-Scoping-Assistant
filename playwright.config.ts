import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: 'tests/e2e', workers: 2, globalSetup: './tests/e2e/global-setup.ts', use: { trace: 'retain-on-failure', baseURL: 'http://127.0.0.1:3001', channel: process.env.PLAYWRIGHT_CHANNEL, launchOptions: process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {} } });

