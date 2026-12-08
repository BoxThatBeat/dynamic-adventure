import { spokenLines, themeIsCurrent, type Character, type Item, type Orientation, type Room, type SpeakLineRequest, type TurnRecord } from '@adventure/shared'
import type { AssetView } from '../hooks/useAsset'
import { spriteChain } from './combat'
import type { DecodeState } from './preload'

/**
 * The scene gate (M10, first live playtest): a room, or a change of who is in it, is shown only
 * once everything it needs has settled, and the first screen of an adventure only once all its
 * starting pictures have. Pure rules here; the hook is hooks/useSceneGate.ts.
 *
 * "Settled" means ready (pictures decoded in the browser, a voice clip fetched, a theme
 * generated) OR failed, refused by a daily limit, switched off in settings, or not applicable.
 * A broken asset never holds the game: and in case something never answers at all, the scene is
 * revealed after REVEAL_TIMEOUT_MS with whatever is ready.
 */

/**
 * Longest wait before a scene is shown anyway (ms). Generous on purpose: a failed or refused
 * picture already counts as settled, so this only ends waits for something that never answers (a
 * stuck generation, a lost listener). A real picture takes 10–30 s, and a new adventure's first
 * room plus icons took about 70 s in the emulator, which runs the image triggers one at a time.
 */
export const REVEAL_TIMEOUT_MS = 90_000

/** The loading veil over the old scene only appears after this (ms), so a quick swap never flashes. */
export const VEIL_DELAY_MS = 250

/** The engine has nothing to wait for on this view (no id, failed, deferred by the daily limit, gone). */
export function terminalStatus(status: AssetView['status']): boolean {
  return status === 'none' || status === 'failed' || status === 'deferred' || status === 'missing'
}

/** URL of a ready view, else null. */
export function readyUrl(view: AssetView): string | null {
  return view.status === 'ready' ? (view.doc.file?.url ?? null) : null
}

/**
 * A chain of pictures (best first: the newest scar of a background, the active variant of a
 * sprite, down to the base) is settled when the picture the scene would show is decoded (or could
 * not be: it then shows the tint/name plate), or when nothing is drawable and nothing is still
 * being drawn. A newer link still being drawn does not hold the scene once an older one is on
 * screen-ready: it cross-fades in later, as before.
 */
export function chainSettled(views: readonly AssetView[], decode: (url: string) => DecodeState | undefined): boolean {
  const ready = views.find((v) => v.status === 'ready')
  if (ready) {
    const url = readyUrl(ready)
    if (!url) return true
    const d = decode(url)
    return d === 'decoded' || d === 'error'
  }
  return views.every((v) => terminalStatus(v.status))
}

/**
 * Asset ids of a room's background, best first, for the orientation the player uses. If the room
 * has no picture for it yet (device rotated), the other orientation's (the scene shows that one
 * while this one is drawn; ensureOrientation queues it).
 */
export function backgroundChain(room: Room, orientation: Orientation): (string | null)[] {
  // Newest link first: the last scar edit, back to the base picture.
  const chain = (o: Orientation) => {
    const v = room.background.variants[o]
    return v ? [v.assetId, ...v.scars.map((s) => s.assetId)].reverse() : null
  }
  return chain(orientation) ?? chain(orientation === 'portrait' ? 'landscape' : 'portrait') ?? []
}

/** Characters standing in the room (the scene draws exactly these). */
export function standingCharacters(room: Room, characters: readonly Character[]): Character[] {
  const byId = new Map(characters.map((c) => [c.id, c]))
  return room.slots.flatMap((s) => {
    const c = s.characterId ? byId.get(s.characterId) : undefined
    return c ? [c] : []
  })
}

/** Identity of a scene: the room and who stands in it. A change of either is gated. */
export function sceneKey(room: Room | null, characters: readonly Character[]): string | null {
  if (!room) return null
  return `${room.id}|${standingCharacters(room, characters)
    .map((c) => c.id)
    .sort()
    .join(',')}`
}

export interface ScenePictures {
  background: (string | null)[]
  /** Sprite chain per standing character. */
  sprites: { characterId: string; chain: (string | null)[] }[]
  /** Hotbar icons (only for the first screen of a session). */
  icons: (string | null)[][]
}

export function scenePictures(room: Room, characters: readonly Character[], orientation: Orientation, hotbar: readonly (Item | null)[] | null): ScenePictures {
  return {
    background: backgroundChain(room, orientation),
    sprites: standingCharacters(room, characters).map((c) => ({ characterId: c.id, chain: spriteChain(c) })),
    icons: (hotbar ?? []).flatMap((it) => (it ? [[it.sprite.assetId]] : [])),
  }
}

/** Theme ids the scene waits for: present characters whose theme is still being made (stored URL: nothing to wait for). */
export function pendingThemeIds(room: Room, characters: readonly Character[]): string[] {
  return standingCharacters(room, characters).flatMap((c) => (c.status === 'active' && themeIsCurrent(c) && !c.themeSongUrl ? [c.themeId!] : []))
}

/**
 * The first clip the voice reader would play for these new entries (narration first when that
 * setting is on, then the first spoken line), or null when nothing would be read.
 */
export function openingClip(adventureId: string, entries: readonly TurnRecord[], opts: { voices: boolean; narration: boolean }): SpeakLineRequest | null {
  for (const t of entries) {
    if (t.input.kind === 'action') continue
    if (opts.narration && t.narration.trim()) return { kind: 'narration', adventureId, n: t.n }
    if (opts.voices) {
      const first = spokenLines(t)[0]
      if (first) return { kind: 'line', adventureId, n: t.n, characterId: first.characterId }
    }
  }
  return null
}
