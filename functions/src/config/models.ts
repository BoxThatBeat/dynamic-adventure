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
  /** Character theme music (M9): 30 s instrumental clips. See "music (M9)" below. */
  music: 'lyria-3-clip-preview',
} as const

export type ModelRole = keyof typeof MODELS

/** Default prebuilt voice (others listed in the TTS docs: Puck, Zephyr, Charon, Fenrir, Aoede…). */
export const DEFAULT_TTS_VOICE = 'Kore'

// ---------------------------------------------------------------- voices / TTS (M8)

/**
 * Text-to-speech, checked 2026-12-06 (not from memory):
 *   - https://aistudio.google.com/docs/speech-generation
 *       TTS models gemini-3.8-flash-tts and gemini-3.8-flash-lite-tts (text in, audio out);
 *       30 prebuilt voices (names + tone words in shared/src/game/voices.ts); a non-streaming
 *       response is WAV (audio/wav, RIFF header), 24 kHz, mono, 16-bit PCM (streaming gives raw
 *       audio/l16). The `text` is read verbatim: delivery goes in a separate style field
 *       (generateContent: `Part.speechMetadata.style`, SDK 3.7), not in the transcript.
 *       Language is detected automatically (100+ languages on Flash-Lite TTS).
 *   - https://aistudio.google.com/docs/pricing
 *       gemini-3.8-flash-lite-tts: free tier; paid $0.50 / 1M text input tokens and $6.00 / 1M
 *       audio output tokens through 2026-12-31, then $1.00 and $12.00 from 2027-01-01.
 *       Audio is 25 tokens per second, so 10 s of speech ≈ $0.0015 (from 2027: $0.003).
 *       gemini-3.8-flash-tts (higher fidelity) is $9 / $18 per 1M audio tokens.
 * Clips are stored as 48 kbit/s mono MP3 (tts/encode.ts) and cached globally by a hash of
 * (pipeline version, model, voice, style, text), so a repeated line is never paid twice.
 */

/** Narrator voice and delivery per preset (only used when the player turns on narration). */
export const NARRATOR_VOICES = {
  fantasy: { voice: 'Sadaltager', style: 'a warm storyteller by the fire, unhurried' },
  scifi: { voice: 'Iapetus', style: 'a calm, clear ship\'s-log narrator' },
  noir: { voice: 'Algenib', style: 'a weary hard-boiled detective, low and dry' },
  horror: { voice: 'Enceladus', style: 'hushed and slow, telling a ghost story' },
} as const satisfies Record<string, { voice: string; style: string }>

// ---------------------------------------------------------------- music (M9)

/**
 * Character themes with Google Lyria, checked 2026-12-06 in the official docs (not from memory;
 * raw copies were read from the pages below; ai.google.dev/gemini-api/docs/* now redirects to
 * aistudio.google.com/docs/*):
 *   - https://aistudio.google.com/docs/music-generation        (how to call it, output)
 *   - https://aistudio.google.com/docs/models/lyria-3-clip-preview
 *   - https://aistudio.google.com/docs/pricing
 *   - https://aistudio.google.com/docs/models                  (what "preview" means)
 *   - https://aistudio.google.com/docs/deprecations, /changelog, /rate-limits, /terms
 * Notes from those pages on that date:
 *   - `lyria-3-clip-preview` ("Lyria 3 Clip"): short clips, loops, previews; ALWAYS 30 seconds;
 *     MP3 output (the guide says 44.1 kHz stereo, the model card and changelog say 48 kHz stereo:
 *     the encoder below accepts either). Released 2026-03-25, no shutdown date announced.
 *   - Called only through the Interactions API: `client.interactions.create({ model, input })`
 *     (REST POST /v1beta/interactions). The result has `output_audio.data` (base64) and
 *     `output_text` (generated lyrics / structure). No request fields for seed, duration,
 *     negative prompt, BPM or vocals: "Instrumental only, no vocals", tempo and key go in the
 *     prompt. Results are not deterministic; single-turn only (no editing a clip).
 *   - Price: $0.04 per clip (per request, not per second). **No free tier.** Not available for
 *     Batch / Flex / Priority. Paid-tier prompts are not used to improve Google's products.
 *   - Preview models may have tighter rate limits (shown in the AI Studio dashboard, not in the
 *     docs) and can be deprecated with at least 2 weeks' notice.
 *   - Every clip carries a SynthID audio watermark. Prompts naming specific artists or asking
 *     for copyrighted lyrics are blocked by safety filters (our prompts never name artists).
 *   - Terms (apply to the whole Gemini API, not only Lyria): users must be 18+, apps must not be
 *     directed at under-18s; the Generative AI Prohibited Use Policy applies; apps serving the
 *     EEA, Switzerland or the UK must use paid services only.
 *   - Also official: `lyria-3-pro-preview` (full songs, $0.08, "previous generation") and
 *     `lyria-3.5` (stable flagship, ~2-minute songs, MP3 or WAV, $0.08). Both are too long and
 *     twice the price for a short character theme; `lyria-realtime-exp` is a streaming
 *     (WebSocket) model for live music, not for cached clips.
 *   - The Interactions API stores interactions server-side by default; we send exactly the
 *     documented request (model + input) for the first live run. Not verified live.
 */
export const MUSIC_PRICE_PER_CLIP_USD = 0.04

/**
 * What is stored: mono MP3 at this bitrate (transcoded in the function, music/encode.ts), so a
 * 30 s theme is about 240 kB instead of the model's stereo file. Long cache headers, public under
 * assets/themes/.
 */
export const MUSIC_OUTPUT = { kbps: 64, maxSeconds: 30 } as const

// ---------------------------------------------------------------- image output size (M3)

/**
 * Output size tiers the image API accepts (`imageConfig.imageSize` on generateContent; the
 * Interactions API calls it `image_size`). Uppercase K is required: "1k" is rejected.
 * Checked 2026-12-06 in https://aistudio.google.com/docs/image-generation ("Aspect ratios and
 * image size") and https://aistudio.google.com/docs/pricing:
 *   - gemini-nano-banana-2.1 supports 1K, 2K and 4K. The 512px tier exists only on
 *     gemini-3.1-flash-image, and that model costs more per 0.5K image ($0.045) than Nano
 *     Banana 2.1 does per 1K image ($0.0336), so sprites and icons also use 1K and are
 *     downscaled server-side (see ASSET_OUTPUT below).
 *   - Every tier costs the same tokens regardless of aspect ratio: 1K = 1120 output tokens
 *     ($0.0336), 2K = 1680 ($0.0504), 4K = 2520 ($0.113) at $30 / 1M image output tokens.
 *   - Input images for edits are billed as input ($1.50 / 1M tokens): about $0.002 per edit.
 */
export const IMAGE_SIZE_TIERS = ['1K', '2K', '4K'] as const
export type ImageSizeTier = (typeof IMAGE_SIZE_TIERS)[number]

/**
 * THE resolution cap. Every image request (generate and edit) is sent with exactly this size.
 * Never raise it: screens above HD upscale with CSS `object-fit: cover` instead.
 */
export const MAX_IMAGE_SIZE: ImageSizeTier = '1K'

/** Pixel size the model returns at 1K, per aspect ratio (same docs table, Nano Banana 2.1). */
export const IMAGE_DIMENSIONS_1K = {
  '1:1': { width: 1024, height: 1024 },
  '3:4': { width: 896, height: 1200 },
  '4:3': { width: 1200, height: 896 },
  '9:16': { width: 768, height: 1376 },
  '16:9': { width: 1376, height: 768 },
} as const

/** Longest edge any requested image may have (1K tier, 16:9 / 9:16). */
export const MAX_IMAGE_LONG_EDGE = 1376

/** Clamp a requested tier to MAX_IMAGE_SIZE (callers may ask for less, never for more). */
export function capImageSize(requested?: string): ImageSizeTier {
  const cap = IMAGE_SIZE_TIERS.indexOf(MAX_IMAGE_SIZE)
  const index = IMAGE_SIZE_TIERS.indexOf(requested as ImageSizeTier)
  return IMAGE_SIZE_TIERS[index < 0 ? cap : Math.min(index, cap)]!
}

/**
 * What is stored after generation (bounding box in px, never upscaled). Backgrounds keep the
 * model's 1K size; sprites and item icons are trimmed to their content and shrunk to the
 * smallest size that stays sharp: a sprite is at most ~45% of a 1080p scene (~490 px) or
 * ~250 CSS px (~750 device px) on a phone; hotbar icons show at 48–96 CSS px.
 */
export const ASSET_OUTPUT = {
  background: { maxWidth: 1376, maxHeight: 1376, quality: 80 },
  backgroundThumb: { maxWidth: 360, maxHeight: 360, quality: 70 },
  sprite: { maxWidth: 768, maxHeight: 768, quality: 85 },
  icon: { maxWidth: 256, maxHeight: 256, quality: 85 },
} as const
