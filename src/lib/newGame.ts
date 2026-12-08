/**
 * The one loading screen of a new adventure (M10) spans two screens: NewGameScreen while the story
 * is written, then GameScreen while the first scene is drawn. These keep the two in step.
 */

/** Share of the loading bar the "writing your story" step fills, before the pictures. */
export const NEW_GAME_WRITTEN = 0.15

const created = new Set<string>()

/** NewGameScreen: this adventure was just made here, so its game screen continues the same loading screen. */
export function rememberNewAdventure(adventureId: string): void {
  created.add(adventureId)
}

export function isNewAdventure(adventureId: string): boolean {
  return created.has(adventureId)
}

/**
 * M14: the player started playing it (tapped "Start playing"): coming back to this game screen
 * later (settings, the saves list, the ending) is an ordinary reopening.
 */
export function forgetNewAdventure(adventureId: string): void {
  created.delete(adventureId)
}
