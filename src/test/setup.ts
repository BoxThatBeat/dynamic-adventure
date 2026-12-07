import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'
import { setImageDecoder } from '../lib/preload'

// jsdom loads no images: every picture "decodes" at once (M10 scene gate, lib/preload.ts).
setImageDecoder(() => Promise.resolve())

afterEach(() => cleanup())
