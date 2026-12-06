import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@adventure/shared': fileURLToPath(new URL('../shared/src/index.ts', import.meta.url)),
    },
  },
  test: {
    name: 'functions',
    environment: 'node',
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    // Emulator tests: `npm run test:integration` from the repo root (vitest.integration.config.ts).
    exclude: ['test/integration/**', '**/node_modules/**'],
    // Tests never reach the real Gemini API.
    env: { GEMINI_PROVIDER: 'mock' },
  },
})
