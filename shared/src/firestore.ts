/**
 * Firestore layout (see .planning/README.md). Only Cloud Functions write; clients read their own
 * adventures and everything under them (M17: including the adventure's generated media).
 * firestore.rules relies on OWNER_FIELD being present on every adventure document.
 */
export const COLLECTIONS = {
  users: 'users',
  adventures: 'adventures',
  /**
   * LEGACY (before M17): the global image cache `assets/{hash}`. Read-only since M17: adventures
   * created before it still show these pictures (client fallback, server read-only fallback);
   * nothing new is ever written here. `npm run legacy-media` removes what no save references.
   */
  assets: 'assets',
  /** LEGACY (before M17): global crafting cache `recipes/{pairKey}`. Read-only, see `assets`. */
  recipes: 'recipes',
  /** LEGACY (before M17): global voice-clip cache `ttsClips/{hash}` (server-only). Read-only. */
  ttsClips: 'ttsClips',
  /** LEGACY (before M17): global character-theme cache `themes/{hash}`. Read-only, see `assets`. */
  themes: 'themes',
  /**
   * Guest list: `allowlist/{lower-cased email}` (document may be empty; optional `note`,
   * `addedAtMs`). Managed in the Firebase console or with `npm run allowlist`; never
   * client-writable. A signed-in player may `get` only their own entry.
   */
  allowlist: 'allowlist',
  /**
   * M18, server-only (rules deny every client read and write): `byokKeys/{uid}`, a player's own
   * Gemini API key, encrypted with AES-256-GCM (functions/src/byok/crypto.ts), plus last 4
   * characters, added / last-validated times and status. The Firestore rules read its `status`
   * (via get(), which does not make it client-readable) to let a key player read their games.
   */
  byokKeys: 'byokKeys',
  /**
   * M18, server-only: `byokAttempts/{uid}`, the key-submission rate bucket and today's count of
   * refused keys. Kept apart from `byokKeys` so removing a key does not reset the count, and from
   * `users/{uid}` so someone who is not let in still gets no user document.
   */
  byokAttempts: 'byokAttempts',
} as const

/** Per-player private docs under `users/{uid}/private/{doc}` (owner may read; no client writes). */
export const USER_PRIVATE = { collection: 'private', settings: 'settings' } as const

export const ADVENTURE_SUBCOLLECTIONS = {
  rooms: 'rooms',
  characters: 'characters',
  turns: 'turns',
  /** M15: `storybook/book` (StorybookDoc), written once by the getStorybook callable. */
  storybook: 'storybook',
  /** M17: this adventure's pictures, `assets/{assetId}` (AssetDoc; was the global `assets/`). */
  assets: 'assets',
  /** M17: this adventure's character themes, `themes/{themeId}` (ThemeDoc). */
  themes: 'themes',
  /** M17: this adventure's voice clips, `ttsClips/{clipId}` (server-written; the owner may read). */
  ttsClips: 'ttsClips',
  /** M17: this adventure's crafting results, `recipes/{pairKey}` (Recipe). */
  recipes: 'recipes',
} as const

/** The subcollections that hold an adventure's generated media (M17). */
export const MEDIA_SUBCOLLECTIONS = [
  ADVENTURE_SUBCOLLECTIONS.assets,
  ADVENTURE_SUBCOLLECTIONS.themes,
  ADVENTURE_SUBCOLLECTIONS.ttsClips,
  ADVENTURE_SUBCOLLECTIONS.recipes,
] as const

/** Field on `adventures/{id}` holding the owner's auth uid. Security rules depend on it. */
export const OWNER_FIELD = 'ownerUid' as const

export const paths = {
  user: (uid: string) => `${COLLECTIONS.users}/${uid}`,
  adventure: (adventureId: string) => `${COLLECTIONS.adventures}/${adventureId}`,
  room: (adventureId: string, roomId: string) =>
    `${COLLECTIONS.adventures}/${adventureId}/${ADVENTURE_SUBCOLLECTIONS.rooms}/${roomId}`,
  character: (adventureId: string, characterId: string) =>
    `${COLLECTIONS.adventures}/${adventureId}/${ADVENTURE_SUBCOLLECTIONS.characters}/${characterId}`,
  turn: (adventureId: string, turnNumber: number) =>
    `${COLLECTIONS.adventures}/${adventureId}/${ADVENTURE_SUBCOLLECTIONS.turns}/${turnNumber}`,
  /** M17: an adventure's picture. */
  asset: (adventureId: string, assetId: string) =>
    `${COLLECTIONS.adventures}/${adventureId}/${ADVENTURE_SUBCOLLECTIONS.assets}/${assetId}`,
  /** M17: an adventure's character theme. */
  theme: (adventureId: string, themeId: string) =>
    `${COLLECTIONS.adventures}/${adventureId}/${ADVENTURE_SUBCOLLECTIONS.themes}/${themeId}`,
  recipe: (adventureId: string, pairKey: string) =>
    `${COLLECTIONS.adventures}/${adventureId}/${ADVENTURE_SUBCOLLECTIONS.recipes}/${pairKey}`,
  /** Before M17 (read-only). */
  legacyAsset: (assetId: string) => `${COLLECTIONS.assets}/${assetId}`,
  legacyTheme: (themeId: string) => `${COLLECTIONS.themes}/${themeId}`,
  allowlistEntry: (email: string) => `${COLLECTIONS.allowlist}/${allowlistId(email)}`,
  settings: (uid: string) => `${COLLECTIONS.users}/${uid}/${USER_PRIVATE.collection}/${USER_PRIVATE.settings}`,
}

/**
 * Cloud Storage layout (M17). Every file generated for an adventure lives under
 * `media/{ownerUid}/{adventureId}/`, so storage.rules can check the owner from the path alone and
 * deleting the adventure deletes one prefix:
 *   images/{assetId}.webp        picture (WebP, alpha for sprites and icons)
 *   images/{assetId}-thumb.webp  small background preview (saves list, end screen)
 *   sources/{assetId}            the model's raw output, input for later edits (server-only)
 *   voice/{clipId}.mp3           voice clips
 *   themes/{themeId}.mp3         character themes
 * Before M17 everything was global and public under `assets/` (+ `asset-sources/`): read-only now.
 */
export const MEDIA_ROOT = 'media'

export const storagePaths = {
  /** Every file of one adventure (trailing slash: a prefix for listing and deleting). */
  adventurePrefix: (uid: string, adventureId: string) => `${MEDIA_ROOT}/${uid}/${adventureId}/`,
  image: (uid: string, adventureId: string, assetId: string) => `${MEDIA_ROOT}/${uid}/${adventureId}/images/${assetId}.webp`,
  thumb: (uid: string, adventureId: string, assetId: string) => `${MEDIA_ROOT}/${uid}/${adventureId}/images/${assetId}-thumb.webp`,
  source: (uid: string, adventureId: string, assetId: string) => `${MEDIA_ROOT}/${uid}/${adventureId}/sources/${assetId}`,
  voice: (uid: string, adventureId: string, clipId: string) => `${MEDIA_ROOT}/${uid}/${adventureId}/voice/${clipId}.mp3`,
  theme: (uid: string, adventureId: string, themeId: string) => `${MEDIA_ROOT}/${uid}/${adventureId}/themes/${themeId}.mp3`,
  /** Before M17 (read-only; only the legacy-media script deletes these). */
  legacyImage: (assetId: string) => `assets/${assetId}.webp`,
  legacyThumb: (assetId: string) => `assets/${assetId}-thumb.webp`,
  legacySource: (assetId: string) => `asset-sources/${assetId}`,
  legacyVoice: (clipId: string) => `assets/tts/${clipId}.mp3`,
  legacyTheme: (themeId: string) => `assets/themes/${themeId}.mp3`,
}

/**
 * Where an adventure's generated media lives (M17, `Adventure.mediaHome`):
 *  - `adventure`: everything under the adventure (every adventure created from M17 on);
 *  - `global`: an adventure from before M17. Its existing pictures, themes, voice clips and recipes
 *    are in the old global caches and are still read from there (never written); everything new
 *    is made under the adventure, exactly as for `adventure`.
 */
export const MEDIA_HOMES = ['global', 'adventure'] as const
export type MediaHome = (typeof MEDIA_HOMES)[number]

/**
 * Allowlist document id for an email address: trimmed and lower-cased, nothing else. Gmail dots
 * and `+tags` are deliberately NOT normalised (`first.last@gmail.com` and `firstlast@gmail.com`
 * are different entries): the match is exact apart from letter case, so an entry admits exactly
 * the address the owner typed.
 */
export function allowlistId(email: string): string {
  return email.trim().toLowerCase()
}
