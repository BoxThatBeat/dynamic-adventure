// Bundles functions/src (and the ../shared sources it imports) into lib/index.js.
// Only packages listed in functions/package.json "dependencies" stay external: Cloud Build
// installs those from functions/package.json on deploy. Everything else, notably
// @adventure/shared, is inlined, because `firebase deploy` uploads only this directory.
import { build, context } from 'esbuild'
import { readFileSync } from 'node:fs'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
const deps = Object.keys(pkg.dependencies ?? {})

/** @type {import('esbuild').BuildOptions} */
const options = {
  entryPoints: ['src/index.ts'],
  outfile: 'lib/index.js',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  tsconfig: 'tsconfig.json',
  external: deps.flatMap((d) => [d, `${d}/*`]),
  logLevel: 'info',
}

if (process.argv.includes('--watch')) {
  const ctx = await context(options)
  await ctx.watch()
} else {
  await build(options)
}
