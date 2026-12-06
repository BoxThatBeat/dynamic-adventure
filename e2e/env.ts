import { accessSync, constants, existsSync } from 'node:fs'
import { delimiter, join } from 'node:path'

/**
 * Where the e2e suite finds things. Shared by playwright.config.ts, the tests and e2e/run.mjs
 * (which repeats the port default; keep them in step).
 */

/** Vite dev server port for the e2e run: fixed and uncommon (5173 belongs to `npm run dev`). */
export const E2E_PORT = Number(process.env.E2E_PORT ?? 5391)
export const E2E_BASE_URL = `http://127.0.0.1:${E2E_PORT}`

export const PROJECT_ID = 'demo-dynamic-adventure'
/** Emulator ports from firebase.json. */
export const FIRESTORE_URL = 'http://127.0.0.1:8080'

/**
 * Chromium to launch:
 * 1. `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` if set (any machine);
 * 2. on NixOS (where Playwright's downloaded browsers do not run without extra libraries), the
 *    first `chromium` / `chromium-browser` / `google-chrome-stable` / `google-chrome` on PATH;
 * 3. otherwise undefined: Playwright's own Chromium (`npx playwright install chromium`).
 */
export function chromiumExecutable(): string | undefined {
  const fromEnv = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim()
  if (fromEnv) return fromEnv
  if (!existsSync('/etc/NIXOS')) return undefined
  for (const name of ['chromium', 'chromium-browser', 'google-chrome-stable', 'google-chrome']) {
    for (const dir of (process.env.PATH ?? '').split(delimiter)) {
      if (!dir) continue
      const candidate = join(dir, name)
      try {
        accessSync(candidate, constants.X_OK)
        return candidate
      } catch {
        // not here
      }
    }
  }
  throw new Error('NixOS: no chromium on PATH. Install one or set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH to a Chromium binary.')
}
