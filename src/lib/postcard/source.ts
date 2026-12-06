import { AssetDocSchema, COLLECTIONS, type AssetDoc } from '@adventure/shared'
import { doc, getDoc } from 'firebase/firestore'
import { db } from '../../firebase'
import type { AssetSource } from './build'
import type { Picture } from './render'

/**
 * Asset source backed by Firestore (`assets/{id}`) and Storage download URLs (M7 postcards).
 *
 * Canvas export needs CORS-clean pixels. Images are fetched with `mode: 'cors'` and decoded from
 * the response blob (`createImageBitmap`), which never taints the canvas; a response without
 * CORS headers simply fails and the scene is drawn as a painted card. `cache: 'reload'` skips
 * the HTTP cache on purpose: the game's <img> tags load the same URLs without CORS (and with a
 * one-year immutable cache header), and a cached non-CORS copy would fail the CORS check.
 * The real bucket needs a CORS configuration for this: see cors.json and NOTES-FOR-USER (M7).
 */

const docs = new Map<string, Promise<AssetDoc | null>>()
const pictures = new Map<string, Promise<Picture | null>>()

function assetDoc(id: string): Promise<AssetDoc | null> {
  let p = docs.get(id)
  if (!p) {
    p = getDoc(doc(db, COLLECTIONS.assets, id))
      .then((snap) => {
        const parsed = AssetDocSchema.safeParse(snap.data())
        // Only ready docs never change; forget the others so a later postcard sees progress.
        if (!parsed.success || parsed.data.status !== 'ready') docs.delete(id)
        return parsed.success ? parsed.data : null
      })
      .catch((err: unknown) => {
        docs.delete(id)
        console.warn('postcard: asset doc unavailable', id, err)
        return null
      })
    docs.set(id, p)
  }
  return p
}

async function decode(blob: Blob): Promise<Picture> {
  if (typeof createImageBitmap === 'function') return createImageBitmap(blob)
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    return img
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function loadCorsPicture(url: string): Promise<Picture | null> {
  try {
    const res = await fetch(url, { mode: 'cors', cache: 'reload', credentials: 'omit' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await decode(await res.blob())
  } catch (err) {
    console.warn('postcard: picture could not be loaded (CORS or network)', url, err)
    return null
  }
}

export const firestoreAssetSource: AssetSource = {
  async resolve(ids) {
    for (const id of ids) {
      const d = await assetDoc(id)
      if (d?.status === 'ready' && d.file) return d.file.url
    }
    return null
  },
  load(url) {
    let p = pictures.get(url)
    if (!p) {
      p = loadCorsPicture(url).then((pic) => {
        if (!pic) pictures.delete(url)
        return pic
      })
      pictures.set(url, p)
    }
    return p
  },
}
