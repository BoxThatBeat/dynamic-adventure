/**
 * The single place for Gemini model ids. Change models here only.
 *
 * Looked up 2026-12-06 in the official Gemini API docs (not from memory):
 *   - Models:  https://ai.google.dev/gemini-api/docs/models  (now 301 → https://aistudio.google.com/docs/models)
 *   - Pricing: https://aistudio.google.com/docs/pricing      (free tier / per-image prices)
 *   - Images:  https://aistudio.google.com/docs/image-generation
 *   - TTS:     https://aistudio.google.com/docs/speech-generation
 *
 * Notes from those pages on that date:
 *   - gemini-3.8-flash: stable Flash, free tier available. (gemini-2.5-flash is deprecated.)
 *   - gemini-3.5-flash-lite: stable Flash-Lite, free tier, cheapest text model.
 *   - gemini-nano-banana-2.1 ("Nano Banana 2.1"): the docs' recommended workhorse for image
 *     generation AND conversational editing. No free tier (~$0.034 per 1K image).
 *     Alternatives: gemini-3.1-flash-image (Nano Banana 2), gemini-3.1-flash-lite-image
 *     (cheaper, but "not optimized for multiple reference inputs or multi-turn editing"),
 *     gemini-3-pro-image (Nano Banana Pro). gemini-2.5-flash-image shuts down 2027-03-15.
 *     The image docs do not mention transparent/alpha output: M3 must plan for chroma keying.
 *   - gemini-3.8-flash-lite-tts: faster/cheaper single-speaker TTS, free tier.
 *     gemini-3.8-flash-tts is the higher-fidelity option.
 */
export const MODELS = {
  /** Orchestrator: tool proposals and narration. */
  text: 'gemini-3.8-flash',
  /** Cheap text jobs: memory summaries, crafting names, classification. */
  textLite: 'gemini-3.5-flash-lite',
  /** Image generation (backgrounds, sprites, items). */
  image: 'gemini-nano-banana-2.1',
  /** Image edits (scars, wounds, armour) on top of a base asset. */
  imageEdit: 'gemini-nano-banana-2.1',
  /** Character line read-out. */
  tts: 'gemini-3.8-flash-lite-tts',
} as const

export type ModelRole = keyof typeof MODELS

/** Default prebuilt voice (others listed in the TTS docs: Puck, Zephyr, Charon, Fenrir, Aoede…). */
export const DEFAULT_TTS_VOICE = 'Kore'
