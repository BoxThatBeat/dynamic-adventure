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
    // M18: obviously fake stand-ins. The owner-key placeholder lets tests see which key a provider
    // was built with; the encryption key is 32 public bytes ("test-only-byok-key-not-a-secret!").
    env: { GEMINI_PROVIDER: 'mock', GEMINI_API_KEY: 'OWNER-KEY-PLACEHOLDER-not-a-real-key', BYOK_ENCRYPTION_KEY: 'dGVzdC1vbmx5LWJ5b2sta2V5LW5vdC1hLXNlY3JldCE=' },
  },
})
