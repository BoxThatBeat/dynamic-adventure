import type { DocumentReference, Transaction } from 'firebase-admin/firestore'

/**
 * Minimal in-memory stand-in for a Firestore transaction (get / getAll / set / update), keyed
 * by document path. Enforces "all reads before any write" like the real thing.
 */
export function fakeTx(initial: Record<string, Record<string, unknown>> = {}) {
  const docs = new Map<string, Record<string, unknown>>(Object.entries(structuredClone(initial)))
  const writes: Array<{ op: 'set' | 'update'; path: string; data: Record<string, unknown> }> = []
  let wrote = false
  const snap = (ref: DocumentReference) => {
    if (wrote) throw new Error('read after write in transaction')
    const data = docs.get(ref.path)
    return {
      id: ref.id,
      ref,
      exists: data !== undefined,
      data: () => (data ? structuredClone(data) : undefined),
      get: (field: string) => field.split('.').reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined), data),
    }
  }
  const deepMerge = (a: Record<string, unknown>, b: Record<string, unknown>): Record<string, unknown> => {
    const out = { ...a }
    for (const [k, v] of Object.entries(b)) {
      out[k] = v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' ? deepMerge(out[k] as Record<string, unknown>, v as Record<string, unknown>) : v
    }
    return out
  }
  const tx = {
    get: async (ref: DocumentReference) => snap(ref),
    getAll: async (...refs: DocumentReference[]) => refs.map(snap),
    set: (ref: DocumentReference, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
      wrote = true
      writes.push({ op: 'set', path: ref.path, data })
      docs.set(ref.path, opts?.merge ? deepMerge(docs.get(ref.path) ?? {}, data) : structuredClone(data))
      return tx
    },
    update: (ref: DocumentReference, data: Record<string, unknown>) => {
      wrote = true
      writes.push({ op: 'update', path: ref.path, data })
      docs.set(ref.path, { ...(docs.get(ref.path) ?? {}), ...structuredClone(data) })
      return tx
    },
  }
  return { tx: tx as unknown as Transaction, docs, writes }
}
