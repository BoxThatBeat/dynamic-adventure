import { getGemini, MockGemini, type GeminiProvider } from '../gemini'
import { installDemoStoryteller } from './demoStoryteller'

let demoInstalled = false

/**
 * The Gemini provider for story calls. Inside the Functions emulator the mock gets the demo
 * storyteller, so the game is playable locally without API calls. Tests (no emulator env)
 * get the plain scriptable MockGemini.
 */
export function storyteller(): GeminiProvider {
  const gemini = getGemini()
  if (!demoInstalled && gemini instanceof MockGemini && process.env.FUNCTIONS_EMULATOR === 'true') {
    installDemoStoryteller(gemini)
    demoInstalled = true
  }
  return gemini
}
