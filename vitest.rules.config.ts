import { defineConfig } from 'vitest/config'

// Security-rules tests. Need the Firestore + Storage emulators (Java), so they are NOT part
// of `npm test`. Run with `npm run test:rules` (wraps them in `firebase emulators:exec`).
export default defineConfig({
  test: {
    name: 'rules',
    environment: 'node',
    include: ['tests/rules/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 20000,
  },
})
