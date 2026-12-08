import { applyPlayerAction, createAdventure, type Preset, type World } from '@adventure/shared'
import { MockGemini, type MockTextReply } from '../src/gemini'
import { demoSetup } from '../src/game/demoStoryteller'
import { SetupReplySchema } from '../src/game/pipeline'
import { PRESET_STYLES } from '../src/game/prompts'

/** A fresh world built from the demo setup (validated like a real LLM reply), with a typed name (M12). */
export function demoWorld(preset: Preset = 'fantasy', seed = 'fixture-seed'): World {
  const { opening: _opening, ...setup } = SetupReplySchema.parse(demoSetup(preset))
  return createAdventure(setup, {
    ownerUid: 'uid-1',
    preset,
    premise: 'A test premise.',
    artStyle: PRESET_STYLES[preset].artStyle,
    seed,
    nowMs: 1_700_000_000_000,
    orientation: 'portrait',
    playerName: 'Traveller',
  }).world
}

/** The player's Attack button (playerAction, no story turn) until a fight is over. */
export function fightWithButtons(world: World): World {
  for (let n = 0; n < 40 && world.adventure.combat && world.adventure.status === 'active'; n++) {
    const foe = world.adventure.combat.enemyIds.find((id) => world.characters[id]?.status === 'active')
    if (!foe) break
    const weapon = world.adventure.player.hotbar.find((it) => it?.class === 'weapon')
    world = applyPlayerAction(world, { kind: 'combat_attack', targetId: foe, itemId: weapon?.id ?? null }, { orientation: 'portrait' }).world
  }
  return world
}

/** Create a place behind the first unexplored, unlocked way out and walk in (one reply, two calls). */
export function travel(ctx: string, name: string): MockTextReply | null {
  const exit = /^- exit "([^"]+)": .* → unexplored$/m.exec(ctx.split('## Current room')[1]?.split('\n## ')[0] ?? '')?.[1]
  if (!exit) return null
  return MockGemini.toolCalls([
    { name: 'create_room', args: { fromExitId: exit, name, description: 'Somewhere new.', backgroundPrompt: `${name.toLowerCase()}, empty`, exits: [{ id: 'onward', label: 'A way onward' }, { id: 'side', label: 'A side way' }] } },
    { name: 'move', args: { exitId: exit } },
  ])
}

/** "Places reached in act N: X of at least Y" says the act still needs new places. */
export const placesShort = (ctx: string) => {
  const m = /^Places reached in act \d: (\d+) of at least (\d+)/m.exec(ctx)
  return !!m && Number(m[1]) < Number(m[2])
}
