import { ThemeDocSchema, themeIsCurrent, themeRequestCandidates, type PlayerSettings, type ResolvedEvent, type ThemeDoc, type World } from '@adventure/shared'
import type { DocumentSnapshot, Transaction } from 'firebase-admin/firestore'
import { MAX_THEME_ATTEMPTS, MAX_THEMES_PER_ADVENTURE, MUSIC_PIPELINE_VERSION, THEME_CLAIM_TTL_MS, THEME_RETRY_COOLDOWN_MS } from '../config/limits'
import { MODELS } from '../config/models'
import { allocateMusic } from '../game/quota'
import { legacyRefs, readsLegacyMedia, refs } from '../game/store'
import { buildThemePrompt, themeIdFor, type ThemePrompt } from './prompt'

/**
 * ================= M9: character themes → the adventure's theme cache (M17) =================
 *
 * Called inside the persisting transactions of takeTurn and playerAction, split in two because a
 * Firestore transaction must do all reads before any write:
 *
 *   const themes = await planThemes(tx, world, events, { uid, settings })   // reads only
 *   ...prepareImageRequests(...) and other reads/writes...
 *   world = themes.apply(world)                                              // writes
 *
 * planThemes decides, for the characters the player dealt with this turn that qualify
 * (shared `themeRequestCandidates`) and for present characters whose theme is still unresolved:
 *   - theme doc exists and is ready → set `themeId` + `themeSongUrl` (free);
 *   - pending / generating → set `themeId` (the client listens to
 *     `adventures/{adventureId}/themes/{id}`), free;
 *   - failed with attempts left, or abandoned → re-queue (counts one against today's music cap);
 *   - missing → create `pending` (the onDocumentWritten trigger generates it in the background)
 *     if the player's daily cap and the adventure's cap allow; otherwise nothing is requested
 *     and the character simply has no theme (the game stays quiet).
 * Nothing at all happens when the player switched themes off: no clip is ever paid for then.
 * A turn never waits for music. M17: theme docs live under the adventure (no sharing between
 * adventures); an adventure from before M17 also finds a *ready* theme in the old global cache
 * (read-only).
 */

export interface ThemePlanOptions {
  uid: string
  settings: PlayerSettings
  nowMs?: number
  /** Character addressed / examined this turn (counts as dealing with them). */
  direct?: { to?: string | null; examined?: string | null }
}

export interface ThemePlan {
  /** Theme ids newly created or re-queued (paid generations). */
  queued: string[]
  /** Candidates left without a theme because a cap was reached. */
  capped: string[]
  /** Apply the decisions: queue writes on the transaction and return the updated world. */
  apply(world: World): World
}

const NOTHING: ThemePlan = { queued: [], capped: [], apply: (w) => w }

export function newThemeDoc(id: string, t: ThemePrompt, nowMs: number): ThemeDoc {
  return {
    id,
    status: 'pending',
    prompt: t.prompt,
    style: t.style,
    model: MODELS.music,
    version: MUSIC_PIPELINE_VERSION,
    file: null,
    attempts: 0,
    error: null,
    claim: null,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  }
}

export type ThemeRetry = 'free' | 'paid' | 'busy' | 'exhausted'

/** Should an existing theme doc be put back to pending? (Same rules as assets, own constants.) */
export function themeRetryDecision(doc: Pick<ThemeDoc, 'status' | 'claim' | 'attempts' | 'updatedAtMs'>, nowMs: number): ThemeRetry {
  switch (doc.status) {
    case 'pending':
      // A pending doc no trigger picked up (lost delivery): re-writing it fires the trigger again; already paid.
      return nowMs - doc.updatedAtMs > THEME_CLAIM_TTL_MS ? 'free' : 'busy'
    case 'generating':
      return !doc.claim || nowMs - doc.claim.atMs > THEME_CLAIM_TTL_MS ? 'paid' : 'busy'
    case 'failed':
      if (doc.attempts < MAX_THEME_ATTEMPTS) return 'paid'
      return nowMs - doc.updatedAtMs >= THEME_RETRY_COOLDOWN_MS ? 'paid' : 'exhausted'
    default:
      return 'busy'
  }
}

function parseTheme(snap: DocumentSnapshot | undefined): ThemeDoc | null {
  if (!snap?.exists) return null
  const parsed = ThemeDocSchema.safeParse(snap.data())
  return parsed.success ? parsed.data : null
}

export async function planThemes(tx: Transaction, adventureId: string, world: World, events: readonly ResolvedEvent[], opts: ThemePlanOptions): Promise<ThemePlan> {
  if (!opts.settings.music.themes) return NOTHING
  const nowMs = opts.nowMs ?? Date.now()
  const here = world.adventure.currentRoomId

  // New requests for characters dealt with this turn.
  const requests = themeRequestCandidates(world, events, opts.direct).map((c) => {
    const t = buildThemePrompt(c, world.adventure.preset)
    return { characterId: c.id, prompt: t, id: themeIdFor(t) }
  })
  // Present characters whose theme id has no URL yet (ready since, or failed / stuck). A theme
  // from before M14 is never followed up: the character gets a new one when dealt with again.
  const unresolved = Object.values(world.characters)
    .filter((c) => c.status === 'active' && c.roomId === here && themeIsCurrent(c) && !c.themeSongUrl)
    .map((c) => ({ characterId: c.id, id: c.themeId! }))
  if (!requests.length && !unresolved.length) return NOTHING

  // ---- reads
  const ids = [...new Set([...requests.map((r) => r.id), ...unresolved.map((r) => r.id)])]
  const snaps = await tx.getAll(...ids.map((id) => refs.theme(adventureId, id)))
  const docs = new Map(ids.map((id, i) => [id, parseTheme(snaps[i])]))
  // An old save's theme may be ready in the global cache: use it as it is (never written there).
  const legacyIds = readsLegacyMedia(world.adventure) ? ids.filter((id) => !docs.get(id)) : []
  const legacySnaps = legacyIds.length ? await tx.getAll(...legacyIds.map((id) => legacyRefs.theme(id))) : []
  legacyIds.forEach((id, i) => {
    const old = parseTheme(legacySnaps[i])
    if (old?.status === 'ready' && old.file) docs.set(id, old)
  })
  const user = await tx.get(refs.user(opts.uid))

  // ---- decide (no writes yet), one decision per theme id, in order (present characters first)
  type Write = { doc: ThemeDoc } | { patch: Partial<ThemeDoc> }
  interface Decision {
    id: string
    url: string | null
    /** 1 = a paid generation (new or re-queued), counted against today's music cap. */
    cost: 0 | 1
    write: Write | null
    isNew: boolean
    characters: string[]
  }
  const decisions = new Map<string, Decision>()
  const adventureLeft = Math.max(0, MAX_THEMES_PER_ADVENTURE - world.adventure.themesRequested)
  let newCount = 0
  const capped: string[] = []

  const consider = (characterId: string, id: string, prompt: ThemePrompt | null) => {
    const known = decisions.get(id)
    if (known) {
      known.characters.push(characterId)
      return
    }
    const doc = docs.get(id) ?? null
    const decide = (d: Omit<Decision, 'characters'>) => decisions.set(id, { ...d, characters: [characterId] })
    if (doc?.status === 'ready' && doc.file) return decide({ id, url: doc.file.url, cost: 0, write: null, isNew: false })
    if (doc) {
      const retry = themeRetryDecision(doc, nowMs)
      if (retry === 'busy' || retry === 'exhausted') return decide({ id, url: null, cost: 0, write: null, isNew: false })
      const patch: Partial<ThemeDoc> = { status: 'pending', claim: null, error: null, attempts: doc.attempts >= MAX_THEME_ATTEMPTS ? 0 : doc.attempts, updatedAtMs: nowMs }
      return decide({ id, url: null, cost: retry === 'free' ? 0 : 1, write: { patch }, isNew: false })
    }
    if (!prompt) return // unresolved id whose doc vanished: leave the character as it is
    if (newCount >= adventureLeft) {
      capped.push(id)
      return
    }
    newCount++
    decide({ id, url: null, cost: 1, write: { doc: newThemeDoc(id, prompt, nowMs) }, isNew: true })
  }
  for (const u of unresolved) consider(u.characterId, u.id, null)
  for (const r of requests) consider(r.characterId, r.id, r.prompt)

  // Daily cap: paid decisions are granted in order; the rest are dropped (no theme for now).
  const all = [...decisions.values()]
  const { granted, quota } = allocateMusic(user.get('quota'), nowMs, all.filter((d) => d.cost === 1).length)
  let left = granted
  const kept = all.filter((d) => {
    if (d.cost === 0) return true
    if (left > 0) {
      left--
      return true
    }
    capped.push(d.id)
    return false
  })
  const newCreated = kept.filter((d) => d.isNew).length

  return {
    queued: kept.filter((d) => d.write).map((d) => d.id),
    capped,
    apply(current: World): World {
      for (const d of kept) {
        if (!d.write) continue
        if ('doc' in d.write) tx.set(refs.theme(adventureId, d.id), d.write.doc)
        else tx.update(refs.theme(adventureId, d.id), d.write.patch)
      }
      if (quota) tx.set(refs.user(opts.uid), { quota: { music: quota } }, { merge: true })
      let changed = false
      const next: World = { ...current, characters: { ...current.characters } }
      for (const d of kept) {
        for (const characterId of d.characters) {
          const c = current.characters[characterId]
          if (!c || (c.themeId === d.id && c.themeSongUrl === d.url && c.themeVersion === MUSIC_PIPELINE_VERSION)) continue
          next.characters[characterId] = { ...c, themeId: d.id, themeSongUrl: d.url, themeVersion: MUSIC_PIPELINE_VERSION }
          changed = true
        }
      }
      if (newCreated) {
        next.adventure = { ...current.adventure, themesRequested: current.adventure.themesRequested + newCreated }
        changed = true
      }
      return changed ? next : current
    },
  }
}
