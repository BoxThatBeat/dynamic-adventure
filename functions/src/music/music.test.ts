import { applyToolCalls, createAdventure, defaultSettings, type ResolvedEvent, type ThemeDoc, type World } from '@adventure/shared'
import { describe, expect, it } from 'vitest'
import { fakeTx } from '../../test/fakeTx'
import { DAILY_MUSIC_LIMIT, MAX_THEME_ATTEMPTS, MAX_THEMES_PER_ADVENTURE, MUSIC_PIPELINE_VERSION } from '../config/limits'
import { MUSIC_OUTPUT } from '../config/models'
import { demoSetup } from '../game/demoStoryteller'
import { SetupReplySchema } from '../game/pipeline'
import { PRESET_STYLES } from '../game/prompts'
import { utcDay } from '../game/quota'
import { defaultMusic } from '../gemini/mock'
import { encodeMonoMp3, parseWav } from '../tts/encode'
import { encodeTheme, isMp3, trimSting } from './encode'
import { planThemes, themeRetryDecision } from './prepare'
import { FEEL_IDS, buildThemePrompt, scoreFeels, themeChoice, themeIdFor } from './prompt'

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
const ADV = 'adv-1'
const themesOf = (docs: Map<string, Record<string, unknown>>) => [...docs.entries()].filter(([p]) => p.startsWith(`adventures/${ADV}/themes/`)).map(([, d]) => d as unknown as ThemeDoc)
const settings = defaultSettings()

describe('theme prompt (M14: a short sting built around the character)', () => {
  it('is built by code: instrumental, a three-second sting, character traits, a light preset colour, no name', () => {
    const { world: w, id } = spawn(world(), 'Pedlar Quill', 'merchant')
    const c = w.characters[id]!
    const t = buildThemePrompt(c, 'fantasy')
    expect(t.style).toBe(PRESET_STYLES.fantasy.musicStyle)
    expect(t.prompt).toMatch(/^Instrumental only, no vocals/)
    expect(t.prompt).toContain('three-second')
    expect(t.prompt).toContain('no intro')
    expect(t.prompt).not.toMatch(/loop/i)
    expect(t.prompt).toContain(`Setting colour, kept subtle: ${PRESET_STYLES.fantasy.musicStyle}`)
    expect(t.prompt).toContain('travelling merchant')
    expect(t.prompt).toContain('chatty')
    expect(t.prompt).toMatch(/Lead instrument: .+ Tempo: about \d+ BPM\. Tonality: /)
    expect(t.prompt).not.toContain('Quill')
    expect(buildThemePrompt(c, 'fantasy')).toEqual(t) // deterministic: cacheable
  })

  it('strips markup and vocal requests from model-written traits', () => {
    const { world: w, id } = spawn(world(), 'Mira', 'npc', { description: 'A <b>singer</b> who sings "lyrics" all day', personality: 'loves to rap' })
    const t = buildThemePrompt(w.characters[id]!, 'noir')
    expect(t.prompt.split('The character:')[1]!.split('Feel:')[0]).not.toMatch(/sing|lyric|rap\b|<|"/i)
    expect(t.prompt).toContain(PRESET_STYLES.noir.musicStyle)
  })

  it('the preset is only a light colour: a short line, not an instrumentation', () => {
    for (const p of ['fantasy', 'scifi', 'noir', 'horror'] as const) {
      expect(PRESET_STYLES[p].musicStyle.length).toBeGreaterThan(10)
      expect(PRESET_STYLES[p].musicStyle.length).toBeLessThan(90)
      expect(PRESET_STYLES[p].musicStyle).toMatch(/^a faint /)
    }
  })

  it('the personality chooses the feel; role, hostility and attitude weigh in', () => {
    const feelOf = (name: string, role: string, extra: Record<string, unknown>) => {
      const { world: w, id } = spawn(world(), name, role, extra)
      return themeChoice(w.characters[id]!, 'fantasy')
    }
    expect(feelOf('Mother Hedda', 'npc', { personality: 'kind and gentle, a healer' }).feel).toBe('warm')
    expect(feelOf('Tobin', 'npc', { personality: 'nervous, jumpy and paranoid' }).feel).toBe('nervous')
    expect(feelOf('Sister Vael', 'npc', { personality: 'cryptic, speaks in riddles, an ancient seer' }).feel).toBe('mystical')
    expect(feelOf('Garrick', 'npc', { personality: 'gruff, blunt and stubborn' }).feel).toBe('gruff')
    expect(feelOf('The Hollow King', 'boss', { personality: 'patient', hostile: true }).feel).toBe('menacing')
    expect(feelOf('Captain Vex', 'enemy', { personality: 'sly and scheming', hostile: true }).feel).toBe('sly')
    // "mad" is a cue at the start of a word only ("made" is not).
    expect(feelOf('Pim', 'npc', { personality: 'a mad inventor' }).feel).toBe('eccentric')
    const { world: pw, id: pid } = spawn(world(), 'Pim', 'npc', { personality: 'made of patience', description: 'A person.' })
    expect(scoreFeels(pw.characters[pid]!).eccentric).toBe(0)
    // Attitude toward the player shows in how the phrase ends.
    const friendly = feelOf('Ada', 'npc', { personality: 'quiet', trust: 80 })
    const wary = feelOf('Bram', 'npc', { personality: 'quiet', trust: -50 })
    expect(friendly.stance).toBe('warm')
    expect(wary.stance).toBe('wary')
  })

  it('two characters of the same setting get materially different prompts (instrument, tempo, tonality, feel)', () => {
    const people: [string, string, Record<string, unknown>][] = [
      ['Mother Hedda', 'npc', { personality: 'kind and gentle, a healer' }],
      ['Captain Vex', 'enemy', { personality: 'sly and scheming', hostile: true }],
      ['Tobin', 'npc', { personality: 'nervous, jumpy and paranoid' }],
      ['Sister Vael', 'npc', { personality: 'cryptic, speaks in riddles' }],
      ['Garrick', 'npc', { personality: 'gruff, blunt and stubborn' }],
      ['Lady Sorrel', 'npc', { personality: 'proud and haughty, an aristocrat' }],
      ['Jory', 'merchant', { personality: 'cheerful, jolly, always laughing' }],
      ['Old Wen', 'npc', { personality: 'weary and lonely, grieving a son' }],
    ]
    // (A room holds at most four characters: each one is made in its own copy of the world.)
    const cast = people.map(([name, role, extra]) => {
      const r = spawn(world(), name, role, extra)
      return r.world.characters[r.id]!
    })
    for (const preset of ['fantasy', 'scifi', 'noir', 'horror'] as const) {
      const choices = cast.map((c) => themeChoice(c, preset))
      const prompts = cast.map((c) => buildThemePrompt(c, preset).prompt)
      // Every pair differs in at least three of: feel, lead instrument, tempo, tonality, phrase shape.
      for (let i = 0; i < choices.length; i++) {
        for (let j = i + 1; j < choices.length; j++) {
          const a = choices[i]!
          const b = choices[j]!
          const differences = [a.feel !== b.feel, a.lead !== b.lead, a.bpm !== b.bpm, a.tonality !== b.tonality, a.shape !== b.shape].filter(Boolean).length
          expect(differences, `${people[i]![0]} vs ${people[j]![0]} in ${preset}`).toBeGreaterThanOrEqual(3)
          expect(prompts[i]).not.toBe(prompts[j])
        }
      }
      expect(new Set(choices.map((c) => c.feel)).size).toBe(people.length) // eight different feels
      expect(new Set(choices.map((c) => c.lead)).size).toBeGreaterThanOrEqual(7)
      const tempos = choices.map((c) => c.bpm)
      expect(Math.max(...tempos) - Math.min(...tempos)).toBeGreaterThanOrEqual(50)
      // Synth leads only in the sci-fi setting.
      const synthLeads = choices.filter((c) => /synth/i.test(c.lead)).length
      expect(preset === 'scifi' || synthLeads === 0, `synth lead outside sci-fi (${preset})`).toBe(true)
    }
  })

  it('even two characters with no personality cues and the same role differ (by hash)', () => {
    const a = spawn(world(), 'Oswin', 'npc', { personality: '', description: 'A person.' })
    const b = spawn(world(), 'Marta', 'npc', { personality: '', description: 'A person.' })
    const ca = themeChoice(a.world.characters[a.id]!, 'fantasy')
    const cb = themeChoice(b.world.characters[b.id]!, 'fantasy')
    const differences = [ca.feel !== cb.feel, ca.lead !== cb.lead, ca.bpm !== cb.bpm, ca.tonality !== cb.tonality, ca.shape !== cb.shape].filter(Boolean).length
    expect(differences).toBeGreaterThanOrEqual(2)
    expect(FEEL_IDS).toContain(ca.feel)
  })

  it('cache key: same prompt and style → same id; differs by style, prompt and version (now 2)', () => {
    const t = { prompt: 'Instrumental only. A theme.', style: 'jazz' }
    expect(themeIdFor(t)).toBe(themeIdFor({ prompt: '  instrumental ONLY.   a theme ', style: 'Jazz' }))
    expect(themeIdFor(t)).not.toBe(themeIdFor({ ...t, style: 'folk' }))
    expect(themeIdFor(t)).not.toBe(themeIdFor({ ...t, prompt: 'Instrumental only. Another theme.' }))
    expect(MUSIC_PIPELINE_VERSION).toBe(2)
    expect(themeIdFor(t)).not.toBe(themeIdFor(t, undefined, 1)) // no M9 30 s loop is ever reused
    expect(themeIdFor(t)).toMatch(/^[a-f0-9]{40}$/)
  })
})

describe('theme audio: a ~3 s sting, trimmed and faded server-side (M14)', () => {
  it('the mock tune is audible, deterministic and differs per prompt', () => {
    const a = defaultMusic({ prompt: 'theme a' })
    const b = defaultMusic({ prompt: 'theme b' })
    expect(defaultMusic({ prompt: 'theme a' }).audio.equals(a.audio)).toBe(true)
    expect(a.audio.equals(b.audio)).toBe(false)
    const pcm = parseWav(a.audio)
    expect(pcm.samples.length / pcm.sampleRate).toBeGreaterThan(3)
    expect(Math.max(...pcm.samples.slice(0, 20000))).toBeGreaterThan(2000)
  })

  it('WAV → a mono MP3 of about three seconds', async () => {
    const out = await encodeTheme(defaultMusic({ prompt: 'x' }).audio, 'audio/wav')
    expect(out.mimeType).toBe('audio/mpeg')
    expect(isMp3(out.data)).toBe(true)
    expect(out.durationMs).toBeGreaterThan(MUSIC_OUTPUT.clipMs - 150)
    expect(out.durationMs).toBeLessThan(MUSIC_OUTPUT.clipMs + 150)
  })

  it('a 30 s stereo-rate MP3 (like Lyria output) becomes a ~3 s clip; only the short clip is kept', async () => {
    const rate = 44100
    const pcm = new Int16Array(rate * 30)
    for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(8000 * Math.sin((2 * Math.PI * 330 * i) / rate))
    const big = encodeMonoMp3(pcm, rate, 192).data
    const out = await encodeTheme(big, 'audio/mpeg')
    expect(out.durationMs).toBeGreaterThan(MUSIC_OUTPUT.clipMs - 150)
    expect(out.durationMs).toBeLessThan(MUSIC_OUTPUT.clipMs + 150)
    expect(out.data.length).toBeLessThan(40_000) // ≈ 24 kB at 64 kbit/s
  })

  it('trimSting starts at the first sound (skipping silence), fades in and out cleanly, and normalises', () => {
    const rate = 8000
    const pcm = new Int16Array(rate * 10)
    // 1.5 s of silence, then a quiet tone.
    for (let i = Math.round(rate * 1.5); i < pcm.length; i++) pcm[i] = Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / rate))
    const out = trimSting(pcm, rate, { clipMs: 3000, fadeInMs: 12, fadeOutMs: 700 })
    expect(out.length).toBe(rate * 3)
    // Sound right away (the silent lead-in was skipped: at most one 20 ms frame of it is kept).
    const firstLoud = out.findIndex((v) => Math.abs(v) > 1000)
    expect(firstLoud).toBeLessThan(rate * 0.06)
    // The last sample is silent, the fade is smooth (no jump), and the peak is raised to ~0.9 of full scale.
    expect(Math.abs(out[out.length - 1]!)).toBeLessThan(50)
    let peak = 0
    for (const v of out) peak = Math.max(peak, Math.abs(v))
    expect(peak).toBeGreaterThan(0.85 * 32767)
    expect(Math.abs(out[0]!)).toBeLessThan(200)
    // A clip shorter than three seconds is kept whole.
    expect(trimSting(new Int16Array(rate).fill(1000), rate).length).toBe(rate)
  })

  it('audio that cannot be decoded is refused (the theme fails; a long clip is never stored)', async () => {
    const junk = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(2000, 7)])
    await expect(encodeTheme(junk, 'audio/mpeg')).rejects.toThrow(/could not be decoded/)
  })
})

describe('planThemes (M9 cache, caps and settings)', () => {
  it('themes switched off: nothing is read, requested or paid for', async () => {
    const { world: w, id } = spawn(world(), 'Pedlar Quill', 'merchant')
    const { tx, writes } = fakeTx()
    const off = { ...settings, music: { ...settings.music, themes: false } }
    const plan = await planThemes(tx, ADV, w, [spoke(id)], { uid: 'alice', settings: off, nowMs: NOW })
    expect(plan.apply(w)).toBe(w)
    expect(writes).toEqual([])
  })

  it('a qualifying character the player dealt with gets a pending theme, charged once', async () => {
    const { world: w, id } = spawn(world(), 'Pedlar Quill', 'merchant')
    const { tx, docs } = fakeTx()
    const plan = await planThemes(tx, ADV, w, [spoke(id)], { uid: 'alice', settings, nowMs: NOW })
    const next = plan.apply(w)
    const [theme] = themesOf(docs)
    expect(theme).toMatchObject({ status: 'pending', attempts: 0, style: PRESET_STYLES.fantasy.musicStyle })
    expect(next.characters[id]).toMatchObject({ themeId: theme!.id, themeSongUrl: null, themeVersion: 2 })
    expect(theme).toMatchObject({ version: 2 })
    expect(next.adventure.themesRequested).toBe(1)
    expect(docs.get('users/alice')).toMatchObject({ quota: { music: { day: utcDay(NOW), count: 1 } } })
    expect(plan.queued).toEqual([theme!.id])
  })

  it('M14: a character with a theme from before the stings gets a new one when dealt with; the old one is not followed up', async () => {
    const { world: base, id } = spawn(world(), 'Pedlar Quill', 'merchant')
    const w: World = { ...base, characters: { ...base.characters, [id]: { ...base.characters[id]!, themeId: 'old-loop', themeSongUrl: 'https://x/old-30s.mp3' } } }
    // Present but not dealt with: nothing is read or paid for (the client simply never plays the old one).
    const quiet = fakeTx()
    expect((await planThemes(quiet.tx, ADV, w, [], { uid: 'alice', settings, nowMs: NOW })).apply(w)).toBe(w)
    expect(quiet.writes).toEqual([])
    // Dealt with: a new sting is requested and replaces the old reference.
    const { tx, docs } = fakeTx()
    const next = (await planThemes(tx, ADV, w, [spoke(id)], { uid: 'alice', settings, nowMs: NOW })).apply(w)
    const [theme] = themesOf(docs)
    expect(theme).toMatchObject({ status: 'pending', version: 2 })
    expect(next.characters[id]).toMatchObject({ themeId: theme!.id, themeSongUrl: null, themeVersion: 2 })
  })

  it('a minor character, or one nobody dealt with, gets nothing', async () => {
    let w = world()
    const rat = spawn(w, 'Giant Rat', 'enemy', { hostile: true, species: 'rat' })
    w = rat.world
    const quiet = spawn(w, 'Oswin', 'npc')
    w = quiet.world
    const { tx, writes } = fakeTx()
    const plan = await planThemes(tx, ADV, w, [spoke(rat.id)], { uid: 'alice', settings, nowMs: NOW })
    expect(plan.apply(w)).toBe(w)
    expect(writes).toEqual([])
  })

  it('cache hit: an existing ready theme is reused for free (URL set at once)', async () => {
    const { world: w, id } = spawn(world(), 'Pedlar Quill', 'merchant')
    const themeId = themeIdFor(buildThemePrompt(w.characters[id]!, 'fantasy'))
    const ready = { id: themeId, status: 'ready', prompt: 'p', style: 's', model: 'm', version: 1, file: { path: 'assets/themes/x.mp3', url: 'https://x/t.mp3', bytes: 10, durationMs: 30000, mimeType: 'audio/mpeg' }, attempts: 1, error: null, claim: null, createdAtMs: 1, updatedAtMs: 1 }
    const { tx, docs, writes } = fakeTx({ [`adventures/${ADV}/themes/${themeId}`]: ready })
    const next = (await planThemes(tx, ADV, w, [spoke(id)], { uid: 'alice', settings, nowMs: NOW })).apply(w)
    expect(next.characters[id]).toMatchObject({ themeId, themeSongUrl: 'https://x/t.mp3' })
    expect(next.adventure.themesRequested).toBe(0)
    expect(writes.filter((x) => x.path.includes('themes/'))).toEqual([])
    expect(docs.get('users/alice')).toBeUndefined()
  })

  it('M17: a ready theme in the old global cache is used by an old save only (read-only); a new adventure makes its own', async () => {
    const { world: base, id } = spawn(world(), 'Pedlar Quill', 'merchant')
    const themeId = themeIdFor(buildThemePrompt(base.characters[id]!, 'fantasy'))
    const ready = { id: themeId, status: 'ready', prompt: 'p', style: 's', model: 'm', version: 2, file: { path: `assets/themes/${themeId}.mp3`, url: 'https://x/old.mp3', bytes: 10, durationMs: 3000, mimeType: 'audio/mpeg' }, attempts: 1, error: null, claim: null, createdAtMs: 1, updatedAtMs: 1 }
    const old: World = { ...base, adventure: { ...base.adventure, mediaHome: 'global' } }
    const a = fakeTx({ [`themes/${themeId}`]: ready })
    const next = (await planThemes(a.tx, ADV, old, [spoke(id)], { uid: 'alice', settings, nowMs: NOW })).apply(old)
    expect(next.characters[id]).toMatchObject({ themeId, themeSongUrl: 'https://x/old.mp3' })
    expect(a.writes.filter((x) => x.path.includes('themes/'))).toEqual([])
    const fresh: World = { ...base, adventure: { ...base.adventure, mediaHome: 'adventure' } }
    const b = fakeTx({ [`themes/${themeId}`]: ready })
    const made = (await planThemes(b.tx, ADV, fresh, [spoke(id)], { uid: 'alice', settings, nowMs: NOW })).apply(fresh)
    expect(made.characters[id]).toMatchObject({ themeId, themeSongUrl: null })
    expect(b.docs.get(`adventures/${ADV}/themes/${themeId}`)).toMatchObject({ status: 'pending' })
  })

  it('per-adventure cap: past MAX_THEMES_PER_ADVENTURE new themes, nothing is requested', async () => {
    const { world: base, id } = spawn(world(), 'Pedlar Quill', 'merchant')
    const w = { ...base, adventure: { ...base.adventure, themesRequested: MAX_THEMES_PER_ADVENTURE } }
    const { tx, writes } = fakeTx()
    const plan = await planThemes(tx, ADV, w, [spoke(id)], { uid: 'alice', settings, nowMs: NOW })
    expect(plan.apply(w).characters[id]!.themeId).toBeNull()
    expect(plan.capped).toHaveLength(1)
    expect(writes).toEqual([])
  })

  it('per-player daily cap: past DAILY_MUSIC_LIMIT nothing is requested', async () => {
    const { world: w, id } = spawn(world(), 'Pedlar Quill', 'merchant')
    const { tx, writes } = fakeTx({ 'users/alice': { quota: { music: { day: utcDay(NOW), count: DAILY_MUSIC_LIMIT } } } })
    const plan = await planThemes(tx, ADV, w, [spoke(id)], { uid: 'alice', settings, nowMs: NOW })
    expect(plan.apply(w).characters[id]!.themeId).toBeNull()
    expect(writes).toEqual([])
  })

  it('a present character whose theme became ready gets its URL; a failed one is retried (bounded)', async () => {
    const { world: base, id } = spawn(world(), 'Pedlar Quill', 'merchant')
    const w: World = { ...base, characters: { ...base.characters, [id]: { ...base.characters[id]!, themeId: 't-ready', themeVersion: 2 } } }
    const ready = { id: 't-ready', status: 'ready', prompt: 'p', style: 's', model: 'm', version: 1, file: { path: 'p', url: 'https://x/r.mp3', bytes: 1, durationMs: 1, mimeType: 'audio/mpeg' }, attempts: 1, error: null, claim: null, createdAtMs: 1, updatedAtMs: 1 }
    const a = fakeTx({ [`adventures/${ADV}/themes/t-ready`]: ready })
    expect((await planThemes(a.tx, ADV, w, [], { uid: 'alice', settings, nowMs: NOW })).apply(w).characters[id]!.themeSongUrl).toBe('https://x/r.mp3')

    const failed = { ...ready, status: 'failed', file: null, attempts: 1, error: 'boom' }
    const b = fakeTx({ [`adventures/${ADV}/themes/t-ready`]: failed })
    await (await planThemes(b.tx, ADV, w, [], { uid: 'alice', settings, nowMs: NOW })).apply(w)
    expect(b.docs.get(`adventures/${ADV}/themes/t-ready`)).toMatchObject({ status: 'pending', error: null })
    expect(b.docs.get('users/alice')).toMatchObject({ quota: { music: { count: 1 } } })

    const exhausted = { ...failed, attempts: MAX_THEME_ATTEMPTS, updatedAtMs: NOW - 1000 }
    expect(themeRetryDecision(exhausted as ThemeDoc, NOW)).toBe('exhausted')
    expect(themeRetryDecision({ ...exhausted, status: 'pending', updatedAtMs: NOW - 60 * 60 * 1000 } as ThemeDoc, NOW)).toBe('free')
    expect(themeRetryDecision({ ...exhausted, status: 'generating', claim: { token: 't', atMs: NOW - 1000 } } as ThemeDoc, NOW)).toBe('busy')
  })
})
