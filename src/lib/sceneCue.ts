/**
 * M16 (phone): while the player reads the full-screen transcript the scene is out of sight. When
 * it changes in a way worth looking at, the transcript's "back to the scene" button gets a cue:
 * a fight started, a new place, or someone arrived (in that order of importance). People leaving,
 * a new line of speech or a hit in a fight are not cues: the transcript already tells them.
 */
export type SceneCue = 'fight' | 'place' | 'arrival'

export interface SceneSignature {
  roomId: string | null
  /** Ids of the characters standing in the scene. */
  cast: readonly string[]
  fight: boolean
}

const RANK: Record<SceneCue, number> = { arrival: 1, place: 2, fight: 3 }

export const SCENE_CUE_TEXT: Record<SceneCue, string> = {
  fight: 'A fight has started',
  place: 'You are somewhere new',
  arrival: 'Someone has arrived',
}

export function sceneSignature(roomId: string | null, castIds: readonly string[], fight: boolean): SceneSignature {
  return { roomId, cast: [...castIds].sort(), fight }
}

/** A stable string for comparing signatures. */
export function signatureKey(s: SceneSignature): string {
  return `${s.roomId ?? ''}|${s.fight ? 1 : 0}|${s.cast.join(',')}`
}

/** What changed from `before` to `after` that is worth a look, if anything. */
export function sceneChange(before: SceneSignature, after: SceneSignature): SceneCue | null {
  if (after.fight && !before.fight) return 'fight'
  if (after.roomId !== before.roomId) return 'place'
  if (after.cast.some((id) => !before.cast.includes(id))) return 'arrival'
  return null
}

/** Keep the more important of two cues (a fight beats a new place beats an arrival). */
export function strongerCue(a: SceneCue | null, b: SceneCue | null): SceneCue | null {
  if (!a) return b
  if (!b) return a
  return RANK[b] > RANK[a] ? b : a
}
