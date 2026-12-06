/**
 * Small pure helpers used across the rules engine. Nothing here touches I/O.
 */

export function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min
  return Math.min(max, Math.max(min, value))
}

/** Round to an integer, then clamp. Non-finite input becomes `min`. */
export function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return clamp(Math.round(value), min, max)
}

export function truncate(text: string, max: number): string {
  const trimmed = text.trim()
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, Math.max(0, max - 1)).trimEnd()}…`
}

/** Lowercase kebab-case slug, ASCII only, max 32 chars. Empty input gives 'x'. */
export function slugify(text: string, max = 32): string {
  const slug = text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '')
  return slug || 'x'
}

/** Deep copy through JSON. Also guarantees the result is plain JSON data. */
export function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export class FirestoreSafetyError extends Error {
  constructor(
    message: string,
    readonly path: string,
  ) {
    super(`${message} at ${path || '<root>'}`)
    this.name = 'FirestoreSafetyError'
  }
}

/**
 * Throws if `value` cannot be written to Firestore as-is: `undefined`, functions, symbols,
 * bigint, NaN/Infinity, class instances (Date, Map, …) or arrays directly inside arrays.
 * The engine's state and events always pass; use this in tests and before writes.
 */
export function assertFirestoreSafe(value: unknown, path = ''): void {
  if (value === null) return
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return
    case 'number':
      if (!Number.isFinite(value)) throw new FirestoreSafetyError('non-finite number', path)
      return
    case 'object':
      break
    default:
      throw new FirestoreSafetyError(`unsupported ${typeof value}`, path)
  }
  if (Array.isArray(value)) {
    value.forEach((entry, i) => {
      if (Array.isArray(entry)) throw new FirestoreSafetyError('nested array', `${path}[${i}]`)
      assertFirestoreSafe(entry, `${path}[${i}]`)
    })
    return
  }
  const proto = Object.getPrototypeOf(value) as unknown
  if (proto !== Object.prototype && proto !== null) {
    throw new FirestoreSafetyError('class instance', path)
  }
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    assertFirestoreSafe(entry, path ? `${path}.${key}` : key)
  }
}
