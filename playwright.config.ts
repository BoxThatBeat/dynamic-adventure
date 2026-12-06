import { defineConfig, devices } from '@playwright/test'
import { E2E_BASE_URL, E2E_PORT, chromiumExecutable } from './e2e/env'

/**
 * Browser end-to-end tests (see README "Browser end-to-end tests"). Run them with
 * `npm run test:e2e`, which builds the functions, starts the Firebase emulators (auth, firestore,
 * functions, storage; demo project, mock storyteller) around `playwright test`; Playwright itself
 * starts the Vite dev server in emulator mode on E2E_PORT (not 5173) and stops it afterwards.
 */
const CI = !!process.env.CI

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  // A test plays a real slice of the game against the emulators (cold functions, image triggers).
  timeout: 180_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  // Every test signs in its own emulator user, so tests may run side by side; the emulators are
  // the bottleneck, not the browser.
  workers: process.env.E2E_WORKERS ? Number(process.env.E2E_WORKERS) : 3,
  // No hidden flakiness locally: a failure is a failure. CI may retry once.
  retries: CI ? 1 : 0,
  forbidOnly: CI,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: E2E_BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    acceptDownloads: true,
    launchOptions: {
      // On NixOS Playwright's downloaded Chromium does not run: use the system one (e2e/env.ts).
      executablePath: chromiumExecutable(),
      // Behave like a real phone/desktop browser: media may only start after a user gesture.
      args: ['--autoplay-policy=user-gesture-required'],
    },
  },
  projects: [
    {
      name: 'phone',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
      },
    },
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1920, height: 1080 },
        deviceScaleFactor: 1,
      },
    },
  ],
  webServer: {
    command: `npx vite --mode emulator --host 127.0.0.1 --port ${E2E_PORT} --strictPort`,
    url: E2E_BASE_URL,
    // Never attach to some other server on the port: fail instead (the runner checks first too).
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
})
