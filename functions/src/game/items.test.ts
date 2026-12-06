import { cloneJson, newRecipe, recipePairKey, type Item, type ItemProposal, type Recipe, type World } from '@adventure/shared'
import { describe, expect, it } from 'vitest'
import { demoWorld } from '../../test/fixtures'
import { turnInputOf } from '../callables/turns'
import { MODELS } from '../config/models'
import { MockGemini, type TextRequest } from '../gemini'
import { buildTurnContext, fallbackNarration, resolveVia, viaLine } from './context'
import { craftUserPrompt, parseRecipeReply, proposeRecipe } from './crafting'
import { demoRecipe, demoTextHandler, installDemoStoryteller, parseContext } from './demoStoryteller'
import { StorytellerError, TAGS, runStoryTurn } from './pipeline'

const hotbar = (w: World) => w.adventure.player.hotbar.filter((it): it is Item => !!it)
const named = (w: World, name: string) => hotbar(w).find((it) => it.name === name)!
const contextOf = (r: TextRequest) => (r.messages[0]!.parts[0] as { text: string }).text

describe('select-to-use: the item via (M5)', () => {
  it('resolves a selected item and its target; a lost item drops the via, a lost target keeps the item', () => {
    const w = demoWorld()
    const tonic = named(w, 'Bitter Tonic')
    const onLever = resolveVia(w, { kind: 'use', itemId: tonic.id, hotspotId: 'rusty-lever' })
    expect(onLever).toMatchObject({ kind: 'use', item: { id: tonic.id }, slot: 2, hotspot: { id: 'rusty-lever' }, character: null })
    expect(resolveVia(w, { kind: 'use', itemId: 'item-99-gone', hotspotId: 'rusty-lever' })).toBeNull()
    expect(resolveVia(w, { kind: 'use', itemId: tonic.id, hotspotId: 'gone' })).toMatchObject({ item: { id: tonic.id }, hotspot: null })
    expect(resolveVia(w, { kind: 'use', itemId: tonic.id, characterId: 'char-1-nobody' })).toMatchObject({ character: null })
  })

  it('tells the orchestrator which item is in play, with its class, tags and description', () => {
    const w = demoWorld()
    const hatchet = named(w, 'Old Hatchet')
    const via = resolveVia(w, { kind: 'use', itemId: hatchet.id, hotspotId: 'rusty-lever' })
    expect(viaLine(via)).toBe(
      `Using item: ${hatchet.id} "Old Hatchet" (hotbar slot 1) on hotspot rusty-lever "rusty lever" (feature). The player selected this item to use on that target: resolve it with use_item (itemId ${hatchet.id}) unless the input clearly asks for something else.`,
    )
    const ctx = buildTurnContext({ world: w, recent: [], input: 'I use the Old Hatchet on the rusty lever', via })
    expect(ctx).toContain('Hotbar (3/8 slots used; class, tags and numbers are what use_item and crafting judge):')
    expect(ctx).toContain(`- slot 1: ${hatchet.id} "Old Hatchet" — weapon; tags blunt,metal; damage 1d6; attack +1; value 1 — Better than bare hands.`)
    expect(ctx).toMatch(/## Player input\nUsing item: /)
    expect(viaLine(resolveVia(w, { kind: 'use', itemId: hatchet.id }))).toMatch(/^Using item: \S+ "Old Hatchet" \(hotbar slot 1\)\. The player selected this item to use: /)
  })

  it('logs typed and tapped item use differently', () => {
    const w = demoWorld()
    const rope = named(w, 'Tinderbox')
    const via = resolveVia(w, { kind: 'use', itemId: rope.id, hotspotId: 'rusty-lever' })
    expect(turnInputOf('I use the Tinderbox on the rusty lever', via, true)).toEqual({ kind: 'hotspot', text: 'I use the Tinderbox on the rusty lever', ref: 'rusty-lever', to: null, item: rope.id })
    expect(turnInputOf('light it up', resolveVia(w, { kind: 'use', itemId: rope.id }))).toEqual({ kind: 'text', text: 'light it up', ref: null, to: null, item: rope.id })
  })

  it('free text without a selection still reaches use_item through the orchestrator (demo storyteller)', async () => {
    const mock = installDemoStoryteller(new MockGemini())
    const w = demoWorld()
    const r = await runStoryTurn(mock, { world: w, input: 'I wedge the hatchet in the gears', recent: [], orientation: 'portrait' })
    const check = r.resolution.events.find((e) => e.type === 'skill_check')
    expect(check).toMatchObject({ itemId: named(w, 'Old Hatchet').id, stat: 'might' })
    expect(check?.type === 'skill_check' && check.modifiers.some((m) => m.source.startsWith('Old Hatchet: blunt, metal') && m.value === 4)).toBe(true)
  })

  it('a selected item on a hotspot rolls use_item with the item\'s tags (demo storyteller)', async () => {
    const mock = installDemoStoryteller(new MockGemini())
    const w = demoWorld()
    const hatchet = named(w, 'Old Hatchet')
    const r = await runStoryTurn(mock, { world: w, input: 'I use the Old Hatchet on the rusty lever', recent: [], orientation: 'portrait', via: { kind: 'use', itemId: hatchet.id, hotspotId: 'rusty-lever', tap: true } })
    expect(r.via).toMatchObject({ kind: 'use', hotspot: { id: 'rusty-lever' } })
    expect(r.resolution.events.find((e) => e.type === 'skill_check')).toMatchObject({ intent: 'use the old hatchet on the rusty lever', difficulty: 'medium', itemId: hatchet.id })
    expect(r.narration).toMatch(/tries to use the old hatchet on the rusty lever/)
  })
})

describe('crafting replies (M5)', () => {
  const a = { name: 'Old Hatchet', class: 'weapon' as const, description: 'Sharp-ish.', tags: ['blunt' as const], attributes: { damage: { count: 1, sides: 6, bonus: 0 }, attackBonus: 1, armor: 0, heal: 0, uses: null, value: 1, keyId: null } }
  const b = { ...a, name: 'Coil of Rope', class: 'tool' as const, tags: ['rope' as const], attributes: { ...a.attributes, damage: null, attackBonus: 0 } }

  it('sends the same prompt for A+B and B+A', () => {
    expect(craftUserPrompt(a, b)).toBe(craftUserPrompt(b, a))
    expect(craftUserPrompt(a, b)).toContain('<item>name: Coil of Rope; class: tool; tags: rope')
  })

  it('parses results and refusals; unknown tags are dropped, a missing result is an error', () => {
    const ok = parseRecipeReply(JSON.stringify({ combinable: true, reason: 'Tied on.', result: { name: 'Rope Axe', description: 'x', class: 'weapon', tags: ['sharp', 'Sparkly', 'Light Source'], spritePrompt: 'axe with rope' } }))
    expect(ok).toEqual({ ok: true, value: { note: 'Tied on.', result: expect.objectContaining({ name: 'Rope Axe', tags: ['sharp', 'light_source'] }) } })
    expect(parseRecipeReply('```json\n{"combinable":false,"reason":"No."}\n```')).toEqual({ ok: true, value: { refusal: 'No.' } })
    expect(parseRecipeReply('{"combinable":true,"reason":""}')).toMatchObject({ ok: false, error: expect.stringContaining('result') })
    expect(parseRecipeReply('nope')).toMatchObject({ ok: false })
  })

  it('asks once more after an unusable reply, then gives up with StorytellerError', async () => {
    const mock = new MockGemini()
    mock.queueText(MockGemini.textReply('garbage'), MockGemini.textReply('{"combinable":false,"reason":"They slide apart."}'))
    await expect(proposeRecipe(mock, 'fantasy', a, b)).resolves.toEqual({ refusal: 'They slide apart.' })
    expect(mock.calls.text[0]!.tag).toBe(TAGS.craft)
    expect(mock.calls.text[0]!.model).toBe(MODELS.textLite) // the cheap text model
    expect(mock.calls.text[0]!.responseJsonSchema).toBeTruthy()
    mock.queueText(MockGemini.textReply('x'), MockGemini.textReply('y'))
    await expect(proposeRecipe(mock, 'fantasy', a, b)).rejects.toBeInstanceOf(StorytellerError)
    mock.queueText(new Error('quota'))
    await expect(proposeRecipe(mock, 'fantasy', a, b)).rejects.toBeInstanceOf(StorytellerError)
  })

  it('demo recipes are deterministic and order-independent; keys and two misc items are refused', () => {
    const x = { name: 'Old Hatchet', cls: 'weapon', tags: ['blunt', 'metal'], damage: { count: 1, sides: 6, bonus: 0 }, heal: 0 }
    const y = { name: 'Coil of Rope', cls: 'tool', tags: ['rope', 'climbing'], damage: null, heal: 0 }
    expect(demoRecipe(x, y)).toEqual(demoRecipe(y, x))
    expect(demoRecipe(x, y).result).toMatchObject({ name: 'Rope-bound Hatchet', class: 'weapon', tags: ['rope', 'climbing', 'blunt', 'metal'] })
    expect(demoRecipe(x, { ...y, cls: 'key' })).toMatchObject({ combinable: false })
    expect(demoRecipe({ ...x, cls: 'misc' }, { ...y, cls: 'misc' })).toMatchObject({ combinable: false })
    // The emulator's craft call answers from the real prompt format.
    const reply = demoTextHandler({ messages: [{ role: 'user', parts: [{ text: craftUserPrompt(a, b) }] }], tag: TAGS.craft })
    expect(parseRecipeReply((reply as { text: string }).text)).toMatchObject({ ok: true, value: { result: { name: 'Rope-bound Hatchet' } } })
  })
})

describe('typed crafting follows the recipe cache (M5)', () => {
  const proposal: ItemProposal = { name: 'Lashed Axe', description: 'Improvised.', class: 'weapon', tags: ['blunt'], spritePrompt: 'axe lashed with rope' }

  async function craftTurn(lookup: (key: string) => Promise<Recipe | null>) {
    const mock = new MockGemini()
    const w = cloneJson(demoWorld())
    // Pick up the rope first so two items can be combined.
    const room = w.rooms[w.adventure.currentRoomId]!
    w.adventure.player.hotbar[3] = room.groundItems.shift()!
    const hatchet = named(w, 'Old Hatchet')
    const rope = named(w, 'Coil of Rope')
    mock.queueText(MockGemini.toolCalls([{ name: 'craft_item', args: { itemIdA: hatchet.id, itemIdB: rope.id, result: proposal } }]), MockGemini.textReply(''), (r) => MockGemini.textReply(contextOf(r)))
    const keys: string[] = []
    const r = await runStoryTurn(mock, { world: w, input: 'tie the rope to the hatchet', recent: [], orientation: 'portrait', recipes: (k) => (keys.push(k), lookup(k)), nowMs: 9 })
    return { r, keys, w, mock }
  }

  it('a cached recipe replaces the orchestrator\'s proposed result', async () => {
    const cached = newRecipe('Old Hatchet', 'Coil of Rope', { result: { ...proposal, name: 'Grapple Axe', spritePrompt: 'grapple axe' } }, 'llm', 1)
    const { r, keys } = await craftTurn(async () => cached)
    expect(keys).toEqual([recipePairKey('Old Hatchet', 'Coil of Rope')])
    expect(hotbar(r.resolution.world).map((i) => i.name)).toContain('Grapple Axe')
    expect(r.newRecipes).toEqual([])
  })

  it('a cached refusal rejects the craft and the narrator hears why', async () => {
    const { r } = await craftTurn(async (k) => ({ ...newRecipe('Old Hatchet', 'Coil of Rope', { refusal: 'The rope keeps slipping off.' }, 'llm', 1), pairKey: k }))
    expect(hotbar(r.resolution.world).map((i) => i.name)).toEqual(['Old Hatchet', 'Tinderbox', 'Bitter Tonic', 'Coil of Rope'])
    expect(r.narration).toContain('Old Hatchet and Coil of Rope cannot be combined: The rope keeps slipping off.')
  })

  it('an uncached pair keeps the proposal and reports it as a new recipe', async () => {
    const { r } = await craftTurn(async () => null)
    // Fallback narration names the craft once, not each ingredient as well.
    expect(fallbackNarration(r.resolution.events)).toBe('Traveller combines Old Hatchet and Coil of Rope into Lashed Axe.')
    expect(hotbar(r.resolution.world).map((i) => i.name)).toContain('Lashed Axe')
    expect(r.newRecipes).toEqual([expect.objectContaining({ pairKey: 'coil-of-rope__old-hatchet', source: 'turn', createdAtMs: 9, result: expect.objectContaining({ name: 'Lashed Axe' }) })])
  })
})

describe('demo storyteller items (M5)', () => {
  it('search finds an item, a friendly character gives one, and contexts parse item tags and the selection', async () => {
    const mock = installDemoStoryteller(new MockGemini())
    const w = demoWorld()
    // The find follows the roll (seeded per world, so this is deterministic either way).
    const found = await runStoryTurn(mock, { world: w, input: 'search the gate', recent: [], orientation: 'portrait' })
    const check = found.resolution.events.find((e) => e.type === 'skill_check')
    expect(check).toBeDefined()
    expect(hotbar(found.resolution.world).some((i) => i.name === 'Rusty Hook')).toBe(check?.type === 'skill_check' && check.success)
    const parsed = parseContext(buildTurnContext({ world: w, recent: [], input: 'x', via: resolveVia(w, { kind: 'use', itemId: named(w, 'Tinderbox').id, hotspotId: 'notice-board' }) }))
    expect(parsed.hotbar[0]).toMatchObject({ name: 'Old Hatchet', tags: ['blunt', 'metal'] })
    expect(parsed.using).toEqual({ itemId: named(w, 'Tinderbox').id, target: { kind: 'hotspot', id: 'notice-board' } })
  })
})
