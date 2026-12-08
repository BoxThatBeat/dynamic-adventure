import { createAdventure, type Preset, type World } from '@adventure/shared'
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
