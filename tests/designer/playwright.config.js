import { defineConfig } from '@playwright/test';

const browserName = process.env.DESIGNER_BROWSER ?? 'chromium';
if (!['chromium', 'firefox'].includes(browserName)) {
  throw new Error(`Unsupported designer test browser: ${browserName}. Use chromium or firefox.`);
}

const use = {
  baseURL: process.env.DESIGNER_BASE_URL ?? 'http://127.0.0.1:8090',
  browserName,
  trace: 'off',
  screenshot: 'off',
};

if (process.env.PW_TEST_CONNECT_WS_ENDPOINT) {
  use.connectOptions = {
    wsEndpoint: process.env.PW_TEST_CONNECT_WS_ENDPOINT,
    exposeNetwork: '<loopback>',
  };
} else if (browserName === 'chromium') {
  use.launchOptions = {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ?? '/usr/bin/chromium',
    args: ['--no-sandbox'],
  };
}

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.js',
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: {
    timeout: 15_000,
  },
  reporter: [
    ['list'],
    ['junit', { outputFile: `test-results/${browserName}-junit.xml` }],
    ['./reporter.mjs', { outputFile: process.env.DESIGNER_REPORT_PATH }],
  ],
  use,
});