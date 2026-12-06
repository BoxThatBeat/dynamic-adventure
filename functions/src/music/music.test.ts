import { applyToolCalls, createAdventure, defaultSettings, type ResolvedEvent, type ThemeDoc, type World } from '@adventure/shared'
import { describe, expect, it } from 'vitest'
import { fakeTx } from '../../test/fakeTx'
import { DAILY_MUSIC_LIMIT, MAX_THEME_ATTEMPTS, MAX_THEMES_PER_ADVENTURE } from '../config/limits'
import { MUSIC_OUTPUT } from '../config/models'
import { demoSetup } from '../game/demoStoryteller'
import { SetupReplySchema } from '../game/pipeline'
import { PRESET_STYLES } from '../game/prompts'
import { utcDay } from '../game/quota'
import { defaultMusic } from '../gemini/mock'
import { encodeMonoMp3, parseWav } from '../tts/encode'
import { encodeTheme, isMp3 } from './encode'
import { planThemes, themeRetryDecision } from './prepare'
import { buildThemePrompt, themeIdFor } from './prompt'

const NOW = Date.UTC(2026, 11, 6, 12)

function world(preset: 'fantasy' | 'noir' = 'fantasy'): World {
  const { opening: _o, ...setup } = SetupReplySchema.parse(demoSetup(preset))
  return createAdventure(setup, { ownerUid: 'alice', preset, premise: '', artStyle: PRESET_STYLES[preset].artStyle, seed: 'seed', nowMs: NOW, orientation: 'portrait' }).world
}

const stats = { maxHp: 8, might: 0, agility: 0, wits: 0, armor: 0, damage: { count: 1, sides: 3 } }
function spawn(w: World, name: string, role: string, extra: Record<string, unknown> = {}): { world: World; id: string } {
  const r = applyToolCalls(w, [{ name: 'spawn_character', args: { name, description: `${name}, a person of the road with a lantern.`, spritePrompt: 'a person', role, hostile: false, species: 'human', personality: 'chatty', goal: 'profit', stats, ...extra } }], { orientation: 'portrait' })
  const id = Object.keys(r.world.characters).find((k) => !w.characters[k])!
  return { world: r.world, id }
}
const spoke = (characterId: string): ResolvedEvent => ({ type: 'character_spoke', summary: 's', characterId, name: 'x', line: 'Hello!', emotion: null, to: 'player', toName: null }) as ResolvedEvent
const themesOf = (docs: Map<string, Record<string, unknown>>) => [...docs.entries()].filter(([p]) => p.startsWith('themes/')).map(([, d]) => d as unknown as ThemeDoc)
const settings = defaultSettings()

describe('theme prompt (M9)', () => {
  it('is built by code: instrumental, loopable, the preset style, character traits, no name', () => {
    const { world: w, id } = spawn(world(), 'Pedlar Quill', 'merchant')
    const c = w.characters[id]!
    const t = buildThemePrompt(c, 'fantasy')
    expect(t.style).toBe(PRESET_STYLES.fantasy.musicStyle)
    expect(t.prompt).toMatch(/^Instrumental only, no vocals/)
    expect(t.prompt).toContain('loop')
    expect(t.prompt).toContain(PRESET_STYLES.fantasy.musicStyle)
    expect(t.prompt).toContain('travelling merchant')
    expect(t.prompt).toContain('chatty')
    expect(t.prompt).not.toContain('Quill')
    expect(buildThemePrompt(c, 'fantasy')).toEqual(t)
  })

  it('strips markup and vocal requests from model-written traits', () => {
    const { world: w, id } = spawn(world(), 'Mira', 'npc', { description: 'A <b>singer</b> who sings "lyrics" all day', personality: 'loves to rap' })
    const t = buildThemePrompt(w.characters[id]!, 'noir')
    expect(t.prompt.split('The character:')[1]).not.toMatch(/sing|lyric|rap\b|<|"/i)
    expect(t.prompt).toContain(PRESET_STYLES.noir.musicStyle)
  })

  it('every preset has a music style line; hostile and boss characters get darker moods', () => {
    for (const p of ['fantasy', 'scifi', 'noir', 'horror'] as const) expect(PRESET_STYLES[p].musicStyle.length).toBeGreaterThan(20)
    const { world: w, id } = spawn(world(), 'Captain Vex', 'enemy', { hostile: true })
    expect(buildThemePrompt(w.characters[id]!, 'fantasy').prompt).toContain('minor key')
  })

  it('cache key: same prompt and style → same id; differs by style, prompt and version', () => {
    const t = { prompt: 'Instrumental only. A theme.', style: 'jazz' }
    expect(themeIdFor(t)).toBe(themeIdFor({ prompt: '  instrumental ONLY.   a theme ', style: 'Jazz' }))
    expect(themeIdFor(t)).not.toBe(themeIdFor({ ...t, style: 'folk' }))
    expect(themeIdFor(t)).not.toBe(themeIdFor({ ...t, prompt: 'Instrumental only. Another theme.' }))
    expect(themeIdFor(t)).not.toBe(themeIdFor(t, undefined, 99))
    expect(themeIdFor(t)).toMatch(/^[a-f0-9]{40}$/)
  })
})

describe('theme audio encoding (M9)', () => {
  it('the mock tune is audible, deterministic and differs per prompt', () => {
    const a = defaultMusic({ prompt: 'theme a' })
    const b = defaultMusic({ prompt: 'theme b' })
    expect(defaultMusic({ prompt: 'theme a' }).audio.equals(a.audio)).toBe(true)
    expect(a.audio.equals(b.audio)).toBe(false)
    const pcm = parseWav(a.audio)
    expect(pcm.samples.length / pcm.sampleRate).toBeGreaterThan(3)
    expect(Math.max(...pcm.samples.slice(0, 20000))).toBeGreaterThan(2000)
  })

  it('WAV → small mono MP3', async () => {
    const out = await encodeTheme(defaultMusic({ prompt: 'x' }).audio, 'audio/wav')
    expect(out.mimeType).toBe('audio/mpeg')
    expect(isMp3(out.data)).toBe(true)
    expect(out.durationMs).toBeGreaterThan(3000)
  })

  it('a big stereo-rate MP3 (like Lyria output) is decoded and re-encoded smaller, capped at 30 s', async () => {
    const rate = 44100
    const pcm = new Int16Array(rate * 32)
    for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(8000 * Math.sin((2 * Math.PI * 330 * i) / rate))
    const big = encodeMonoMp3(pcm, rate, 192).data
    const out = await encodeTheme(big, 'audio/mpeg')
    expect(out.data.length).toBeLessThan(big.length / 2)
    expect(out.durationMs).toBeLessThanOrEqual(MUSIC_OUTPUT.maxSeconds * 1000 + 100)
    expect(out.durationMs).toBeGreaterThan(29_000)
  })

  it('keeps an undecodable "MP3" as it is', async () => {
    const junk = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(2000, 7)])
    const out = await encodeTheme(junk, 'audio/mpeg')
    expect(out.data.equals(junk)).toBe(true)
  })
})

describe('planThemes (M9 cache, caps and settings)', () => {
  it('themes switched off: nothing is read, requested or paid for', async () => {
    const { world: w, id } = spawn(world(), 'Pedlar Quill', 'merchant')
    const { tx, writes } = fakeTx()
    const off = { ...settings, music: { ...settings.music, themes: false } }
    const plan = await planThemes(tx, w, [spoke(id)], { uid: 'alice', settings: off, nowMs: NOW })
    expect(plan.apply(w)).toBe(w)
    expect(writes).toEqual([])
  })

  it('a qualifying character the player dealt with gets a pending theme, charged once', async () => {
    const { world: w, id } = spawn(world(), 'Pedlar Quill', 'merchant')
    const { tx, docs } = fakeTx()
    const plan = await planThemes(tx, w, [spoke(id)], { uid: 'alice', settings, nowMs: NOW })
    const next = plan.apply(w)
    const [theme] = themesOf(docs)
    expect(theme).toMatchObject({ status: 'pending', attempts: 0, style: PRESET_STYLES.fantasy.musicStyle })
    expect(next.characters[id]).toMatchObject({ themeId: theme!.id, themeSongUrl: null })
    expect(next.adventure.themesRequested).toBe(1)
    expect(docs.get('users/alice')).toMatchObject({ quota: { music: { day: utcDay(NOW), count: 1 } } })
    expect(plan.queued).toEqual([theme!.id])
  })

  it('a minor character, or one nobody dealt with, gets nothing', async () => {
    let w = world()
    const rat = spawn(w, 'Giant Rat', 'enemy', { hostile: true, species: 'rat' })
    w = rat.world
    const quiet = spawn(w, 'Oswin', 'npc')
    w = quiet.world
    const { tx, writes } = fakeTx()
    const plan = await planThemes(tx, w, [spoke(rat.id)], { uid: 'alice', settings, nowMs: NOW })
    expect(plan.apply(w)).toBe(w)
    expect(writes).toEqual([])
  })

  it('cache hit: an existing ready theme is reused for free (URL set at once)', async () => {
    const { world: w, id } = spawn(world(), 'Pedlar Quill', 'merchant')
    const themeId = themeIdFor(buildThemePrompt(w.characters[id]!, 'fantasy'))
    const ready = { id: themeId, status: 'ready', prompt: 'p', style: 's', model: 'm', version: 1, file: { path: 'assets/themes/x.mp3', url: 'https://x/t.mp3', bytes: 10, durationMs: 30000, mimeType: 'audio/mpeg' }, attempts: 1, error: null, claim: null, createdAtMs: 1, updatedAtMs: 1 }
    const { tx, docs, writes } = fakeTx({ [`themes/${themeId}`]: ready })
    const next = (await planThemes(tx, w, [spoke(id)], { uid: 'alice', settings, nowMs: NOW })).apply(w)
    expect(next.characters[id]).toMatchObject({ themeId, themeSongUrl: 'https://x/t.mp3' })
    expect(next.adventure.themesRequested).toBe(0)
    expect(writes.filter((x) => x.path.startsWith('themes/'))).toEqual([])
    expect(docs.get('users/alice')).toBeUndefined()
  })

  it('per-adventure cap: past MAX_THEMES_PER_ADVENTURE new themes, nothing is requested', async () => {
    const { world: base, id } = spawn(world(), 'Pedlar Quill', 'merchant')
    const w = { ...base, adventure: { ...base.adventure, themesRequested: MAX_THEMES_PER_ADVENTURE } }
    const { tx, writes } = fakeTx()
    const plan = await planThemes(tx, w, [spoke(id)], { uid: 'alice', settings, nowMs: NOW })
    expect(plan.apply(w).characters[id]!.themeId).toBeNull()
    expect(plan.capped).toHaveLength(1)
    expect(writes).toEqual([])
  })

  it('per-player daily cap: past DAILY_MUSIC_LIMIT nothing is requested', async () => {
    const { world: w, id } = spawn(world(), 'Pedlar Quill', 'merchant')
    const { tx, writes } = fakeTx({ 'users/alice': { quota: { music: { day: utcDay(NOW), count: DAILY_MUSIC_LIMIT } } } })
    const plan = await planThemes(tx, w, [spoke(id)], { uid: 'alice', settings, nowMs: NOW })
    expect(plan.apply(w).characters[id]!.themeId).toBeNull()
    expect(writes).toEqual([])
  })

  it('a present character whose theme became ready gets its URL; a failed one is retried (bounded)', async () => {
    const { world: base, id } = spawn(world(), 'Pedlar Quill', 'merchant')
    const w: World = { ...base, characters: { ...base.characters, [id]: { ...base.characters[id]!, themeId: 't-ready' } } }
    const ready = { id: 't-ready', status: 'ready', prompt: 'p', style: 's', model: 'm', version: 1, file: { path: 'p', url: 'https://x/r.mp3', bytes: 1, durationMs: 1, mimeType: 'audio/mpeg' }, attempts: 1, error: null, claim: null, createdAtMs: 1, updatedAtMs: 1 }
    const a = fakeTx({ 'themes/t-ready': ready })
    expect((await planThemes(a.tx, w, [], { uid: 'alice', settings, nowMs: NOW })).apply(w).characters[id]!.themeSongUrl).toBe('https://x/r.mp3')

    const failed = { ...ready, status: 'failed', file: null, attempts: 1, error: 'boom' }
    const b = fakeTx({ 'themes/t-ready': failed })
    await (await planThemes(b.tx, w, [], { uid: 'alice', settings, nowMs: NOW })).apply(w)
    expect(b.docs.get('themes/t-ready')).toMatchObject({ status: 'pending', error: null })
    expect(b.docs.get('users/alice')).toMatchObject({ quota: { music: { count: 1 } } })

    const exhausted = { ...failed, attempts: MAX_THEME_ATTEMPTS, updatedAtMs: NOW - 1000 }
    expect(themeRetryDecision(exhausted as ThemeDoc, NOW)).toBe('exhausted')
    expect(themeRetryDecision({ ...exhausted, status: 'pending', updatedAtMs: NOW - 60 * 60 * 1000 } as ThemeDoc, NOW)).toBe('free')
    expect(themeRetryDecision({ ...exhausted, status: 'generating', claim: { token: 't', atMs: NOW - 1000 } } as ThemeDoc, NOW)).toBe('busy')
  })
})
