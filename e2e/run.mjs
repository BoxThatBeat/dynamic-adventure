#!/usr/bin/env node
// `npm run test:e2e [-- <playwright args>]`: build the functions, start the Firebase emulators
// (auth, firestore, functions, storage; demo project, so MockGemini and the demo storyteller)
// around `playwright test`, and always shut everything down. Playwright starts and stops the
// Vite dev server itself (playwright.config.ts `webServer`). Extra arguments go to Playwright,
// e.g. `npm run test:e2e -- --project=desktop e2e/items.spec.ts` or `-- --headed` / `-- --ui`.
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:net'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// Keep in step with e2e/env.ts.
const port = Number(process.env.E2E_PORT ?? 5391)

function portFree(p) {
  return new Promise((done) => {
    const srv = createServer()
    srv.once('error', () => done(false))
    srv.once('listening', () => srv.close(() => done(true)))
    srv.listen(p, '127.0.0.1')
  })
}

if (!(await portFree(port))) {
  console.error(`\ntest:e2e: port ${port} on 127.0.0.1 is already in use, so the e2e Vite server cannot start.`)
  console.error('Stop whatever listens there (a previous run?), or pick another port with E2E_PORT=<port>.\n')
  process.exit(1)
}

const build = spawnSync('npm', ['--prefix', 'functions', 'run', 'build'], { cwd: root, stdio: 'inherit' })
if (build.status !== 0) process.exit(build.status ?? 1)

const quote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`
const pwCommand = ['npx', 'playwright', 'test', ...process.argv.slice(2)].map(quote).join(' ')

const child = spawn(
  'firebase',
  // QUIET: the functions' own logs (one line per callable) would bury Playwright's report;
  // set E2E_EMULATOR_LOGS=INFO to see them while debugging.
  ['emulators:exec', '--only', 'auth,firestore,functions,storage', '--project', 'demo-dynamic-adventure', '--log-verbosity', process.env.E2E_EMULATOR_LOGS ?? 'QUIET', pwCommand],
  {
    cwd: root,
    stdio: 'inherit',
    env: {
      ...process.env,
      E2E_PORT: String(port),
      // Emulator-only (functions/src/game/rateLimit.ts effectiveRule): the demo storyteller answers in
      // about a second, so the per-player burst limits would otherwise trip during scripted play.
      // Refill rates stay as in production; the rate-limit test empties a bucket to see the real message.
      EMULATOR_RATE_LIMIT_BURST: process.env.EMULATOR_RATE_LIMIT_BURST ?? '1000',
      // Emulator-only (functions/src/access/allowlist.ts allowlistMode): enforce the guest list as in
      // production. Every test's player is put on the list before signing in (fixtures.ts signIn),
      // except in the guest-list tests themselves.
      EMULATOR_ENFORCE_ALLOWLIST: process.env.EMULATOR_ENFORCE_ALLOWLIST ?? 'true',
    },
  },
)
// Ctrl+C reaches the whole process group; firebase then stops the emulators and Playwright
// stops Vite. Just wait for the child to finish.
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig))
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
