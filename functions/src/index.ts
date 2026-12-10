// Keep this import first (see globalOptions.ts).
import './globalOptions'

// M19: the only callables an unapproved account may use (no requirePlayer).
export { getAccess } from './callables/access'
export { requestAccess } from './callables/accessRequests'
// M18/M19: owner-funded or approved people store or remove their own Gemini key (requireMember).
export { setGeminiKey, removeGeminiKey } from './callables/geminiKey'
// M19: the admin page (adminCallable: admin flag re-read on every call).
export { adminListAccess, adminDecideRequest, adminSetFunding, adminRevokeAccess } from './callables/admin'
// Every other callable is declared with playerCallable (callables/player.ts): the guard first.
export { ping } from './callables/ping'
export { createAdventure, renameAdventure, deleteAdventure } from './callables/adventures'
export { takeTurn, playerAction, ensureOrientation } from './callables/turns'
export { retryAsset } from './callables/assets'
export { craftItems } from './callables/crafting'
export { tradeItem } from './callables/trade'
export { speakLine } from './callables/speech'
export { updateSettings, getAllowances } from './callables/settings'
export { getStorybook } from './callables/storybook'
export { generateAsset } from './images/trigger'
export { generateTheme } from './music/trigger'
