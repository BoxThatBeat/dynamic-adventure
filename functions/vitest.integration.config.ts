import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Emulator integration tests: callables run in-process (so MockGemini is scriptable) against
// the Firestore emulator through the Admin SDK. Needs FIRESTORE_EMULATOR_HOST, so run them
// from the repo root with `npm run test:integration` (wraps them in `firebase emulators:exec`).
export default defineConfig({
  resolve: {
    alias: {
      '@adventure/shared': fileURLToPath(new URL('../shared/src/index.ts', import.meta.url)),
    },
  },
  test: {
    name: 'functions-integration',
    environment: 'node',
    include: ['test/integration/**/*.int.test.ts'],
    setupFiles: ['test/integration/setup.ts'],
    fileParallelism: false,
    testTimeout: 60000,
    hookTimeout: 30000,
    // M18: obviously fake stand-ins (see vitest.config.ts).
    env: {
      GEMINI_PROVIDER: 'mock',
      GCLOUD_PROJECT: 'demo-dynamic-adventure',
      RATE_LIMITS: 'off',
      GEMINI_API_KEY: 'OWNER-KEY-PLACEHOLDER-not-a-real-key',
      BYOK_ENCRYPTION_KEY: 'dGVzdC1vbmx5LWJ5b2sta2V5LW5vdC1hLXNlY3JldCE=',
    },
  },
})
