/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    // The Firebase SDK chunk alone is ~510 kB (155 kB gzip); it is split out below.
    chunkSizeWarningLimit: 600,
    rolldownOptions: {
      output: {
        // Keep the (large, rarely changing) Firebase SDK in its own cacheable chunk.
        codeSplitting: {
          groups: [
            { name: 'firebase', test: /node_modules[\\/]@?firebase/ },
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
          ],
        },
      },
    },
  },
  test: {
    // `npm test` at the root runs these projects, then the functions/ suite.
    // Firestore/Storage rules tests need the emulators (Java): see `npm run test:rules`.
    projects: [
      {
        extends: true,
        test: {
          name: 'client',
          environment: 'jsdom',
          globals: true,
          include: ['src/**/*.test.{ts,tsx}'],
          setupFiles: ['./src/test/setup.ts'],
        },
      },
      {
        test: {
          name: 'shared',
          environment: 'node',
          include: ['shared/src/**/*.test.ts'],
        },
      },
    ],
  },
})
