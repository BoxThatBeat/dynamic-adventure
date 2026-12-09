// Keep this import first (see globalOptions.ts).
import './globalOptions'

export { ping } from './callables/ping'
export { getAccess } from './callables/access'
// M18: how someone not on the guest list gets in with their own Gemini key (no requirePlayer).
export { setGeminiKey, removeGeminiKey } from './callables/geminiKey'
// Every other callable is declared with playerCallable (callables/player.ts): guest list first.
export { createAdventure, renameAdventure, deleteAdventure } from './callables/adventures'
export { takeTurn, playerAction, ensureOrientation } from './callables/turns'
export { retryAsset } from './callables/assets'
export { craftItems } from './callables/crafting'
export { speakLine } from './callables/speech'
export { updateSettings, getAllowances } from './callables/settings'
export { getStorybook } from './callables/storybook'
export { generateAsset } from './images/trigger'
export { generateTheme } from './music/trigger'
