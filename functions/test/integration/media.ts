import { AssetDocSchema, type AssetDoc } from '@adventure/shared'
import { db } from '../../src/firebase'
import { runAssetJob, type AssetJobDeps } from '../../src/images/job'

/**
 * M17 helpers: every adventure keeps its own media under adventures/{id}/assets (themes, ttsClips,
 * recipes likewise). A collection-group query finds them all; the legacy global `assets`
 * collection (no parent document) is left out.
 */
export interface AssetRef {
  adventureId: string
  id: string
}

/** Every per-adventure asset with this status, in a fixed order (adventure, then id). */
export async function assetsWithStatus(status: string): Promise<AssetRef[]> {
  const snap = await db().collectionGroup('assets').where('status', '==', status).get()
  return snap.docs
    .filter((d) => d.ref.parent.parent)
    .map((d) => ({ adventureId: d.ref.parent.parent!.id, id: d.id }))
    .sort((a, b) => a.adventureId.localeCompare(b.adventureId) || a.id.localeCompare(b.id))
}

/** All asset docs of one adventure, by id. */
export async function adventureAssets(adventureId: string): Promise<AssetDoc[]> {
  return (await db().collection(`adventures/${adventureId}/assets`).get()).docs.map((d) => AssetDocSchema.parse(d.data())).sort((a, b) => a.id.localeCompare(b.id))
}

/** Run the image trigger's body for pending assets until none are left (parents before re-queued children). */
export async function drainAssets(deps: () => AssetJobDeps): Promise<AssetRef[]> {
  const ran: AssetRef[] = []
  for (let round = 0; round < 10; round++) {
    const pending = await assetsWithStatus('pending')
    if (!pending.length) return ran
    for (const a of pending) {
      await runAssetJob(a.adventureId, a.id, deps())
      ran.push(a)
    }
  }
  throw new Error('drain did not settle')
}
