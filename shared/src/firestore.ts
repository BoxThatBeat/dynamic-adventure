/**
 * Firestore layout (see .planning/README.md). Only Cloud Functions write; clients read
 * their own adventures (and subcollections) plus the global `assets` and `recipes` caches.
 * firestore.rules relies on OWNER_FIELD being present on every adventure document.
 */
export const COLLECTIONS = {
  users: 'users',
  adventures: 'adventures',
  assets: 'assets',
  recipes: 'recipes',
  /** Global voice-clip cache (M8, server-only): `ttsClips/{hash}`. */
  ttsClips: 'ttsClips',
  /** Global character-theme cache (M9): `themes/{hash}`; signed-in clients may read. */
  themes: 'themes',
  /**
   * Guest list: `allowlist/{lower-cased email}` (document may be empty; optional `note`,
   * `addedAtMs`). Managed in the Firebase console or with `npm run allowlist`; never
   * client-writable. A signed-in player may `get` only their own entry.
   */
  allowlist: 'allowlist',
} as const

/** Per-player private docs under `users/{uid}/private/{doc}` (owner may read; no client writes). */
export const USER_PRIVATE = { collection: 'private', settings: 'settings' } as const

export const ADVENTURE_SUBCOLLECTIONS = {
  rooms: 'rooms',
  characters: 'characters',
  turns: 'turns',
  /** M15: `storybook/book` (StorybookDoc), written once by the getStorybook callable. */
  storybook: 'storybook',
} as const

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
  asset: (assetId: string) => `${COLLECTIONS.assets}/${assetId}`,
  recipe: (pairKey: string) => `${COLLECTIONS.recipes}/${pairKey}`,
  allowlistEntry: (email: string) => `${COLLECTIONS.allowlist}/${allowlistId(email)}`,
  settings: (uid: string) => `${COLLECTIONS.users}/${uid}/${USER_PRIVATE.collection}/${USER_PRIVATE.settings}`,
}

/**
 * Allowlist document id for an email address: trimmed and lower-cased, nothing else. Gmail dots
 * and `+tags` are deliberately NOT normalised (`first.last@gmail.com` and `firstlast@gmail.com`
 * are different entries): the match is exact apart from letter case, so an entry admits exactly
 * the address the owner typed.
 */
export function allowlistId(email: string): string {
  return email.trim().toLowerCase()
}
