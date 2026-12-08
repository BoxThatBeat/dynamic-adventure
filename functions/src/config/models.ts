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
 *
 * Live check, 2026-12-06 (first real-model smoke test, v1beta ListModels): all five ids below
 * exist and support generateContent (lyria-3-clip-preview too, besides the Interactions API).
 * Text, JSON mode, function calling and TTS were exercised for real. Images and music were first
 * refused (429 "limit: 0 ... Free Tier", the key's project had no billing); after billing was
 * turned on the same day, backgrounds, sprites, icons, both kinds of edit and a Lyria clip were
 * generated for real (timings and sizes in the image and music notes below).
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
  /** Character theme music (M9): 30 s instrumental clips, trimmed to a ~3 s sting (M14). See "music (M9)" below. */
  music: 'lyria-3-clip-preview',
} as const

export type ModelRole = keyof typeof MODELS

/**
 * REST API version the SDK client talks to. @google/genai 3.7 defaults to `v1` for the Gemini
 * API, but on `v1` (live, 2026-12-06) generateContent rejects `generationConfig.speechConfig`
 * and `Part.speechMetadata` ("Unknown name ... Cannot find field", so every voice line failed)
 * and the Interactions API (Lyria) answers 404 "only available in v1beta". Everything we use
 * works on `v1beta`, the version all of the docs' REST examples use.
 */
export const GEMINI_API_VERSION = 'v1beta'

/**
 * Thinking level sent with every text call to these models unless the request sets its own
 * (`thinkingConfig.thinkingLevel`). Measured in the first real-model smoke test (2026-12-06,
 * standard tier): gemini-3.8-flash with the API's default thinking took 77–253 s for a
 * one-sentence reply (server-timing confirmed it was server-side), far past the 120 s callable
 * timeout; with LOW it answered in about 1 s and the orchestrator still used the tools well.
 * MINIMAL is rejected by gemini-3.8-flash ("not supported for this model"). gemini-3.5-flash-lite
 * does not think by default (≈0.5 s), so it needs no entry.
 */
export const THINKING_LEVELS: Partial<Record<string, 'low' | 'medium' | 'high'>> = {
  [MODELS.text]: 'low',
}

/**
 * Text model that answers when the primary is overloaded, rate-limited or too slow (only for
 * the first call of an exchange: a function-calling turn then stays on whoever answered, as
 * thought signatures belong to one model). In the smoke test gemini-3.8-flash on an unbilled key
 * answered 503 "high demand" or took 3-4 minutes per call, while gemini-3.5-flash-lite ran whole
 * turns (setup, tool rounds, narrator, memory) in about 5 s with valid tool calls and JSON.
 */
export const TEXT_FALLBACKS: Partial<Record<string, string>> = {
  [MODELS.text]: MODELS.textLite,
}

/** How long the primary text model gets before its fallback is asked instead (see above). */
export const PRIMARY_TEXT_PATIENCE_MS = 40_000

/**
 * After the primary failed (overload, quota, timeout), a warm instance sends text calls straight
 * to the fallback for this long, so a turn does not wait out the patience twice (orchestrator and
 * narrator) on every turn while the primary is down. Then the primary is tried again.
 */
export const PRIMARY_TEXT_COOLDOWN_MS = 5 * 60_000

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
 *       Verified live 2026-12-06 (on v1beta only, see GEMINI_API_VERSION): audio/wav, 24 kHz mono
 *       16-bit, 25 audio tokens per second, about 2 s per line; a transcription of the result was
 *       word for word and the style was audible in it (Algenib "older male, weary", Aoede
 *       "woman, late 20s, pleading"). The docs now show TTS through the Interactions API
 *       (`speech_config: [{ voice }]`, a `speech_metadata` annotation); that works too.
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
 *     documented request (model + input) for the first live run.
 *   - Live 2026-12-06: needs API version v1beta (v1 answers 404); an unknown field gets 400
 *     "Unknown parameter". On a billed key one clip took 11 s: audio/mpeg, 44.1 kHz stereo,
 *     28.6 s, decoded by mpg123-decoder without errors, model text "<instrumental>", and a
 *     listening model heard no vocals (it called the ending abrupt: check the loop by ear).
 */
export const MUSIC_PRICE_PER_CLIP_USD = 0.04

/**
 * Re-checked 2026-12-08 for M14 (https://aistudio.google.com/docs/music-generation): "The Lyria 3
 * Clip model always generates a 30-second clip." There is still no duration (or seed / BPM)
 * request field; only `lyria-3.5` (full songs, "a couple of minutes", $0.08) lets the prompt
 * influence the length, and not down to a few seconds. So the 30 s clip is trimmed here instead.
 *
 * What is stored (music/encode.ts): a ~3 s sting cut from the clip (from the first sound, after
 * any silent lead-in), with a short fade-in against clicks and a smooth fade-out, peak-normalised,
 * as mono MP3 at this bitrate (≈ 24 kB). Only the short clip is stored; the 30 s original is not.
 * Long cache headers, public under assets/themes/.
 */
export const MUSIC_OUTPUT = { kbps: 64, clipMs: 3000, fadeInMs: 12, fadeOutMs: 700 } as const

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
 *   - Live 2026-12-06: the model returns JPEG at exactly the sizes below (9:16, 16:9, 3:4, 1:1
 *     seen), 11–15 s per picture or edit. Usage per picture was 1440–1540 candidate tokens plus
 *     500–1400 thinking tokens, more than the 1120 the pricing page lists, so check the real
 *     cost per picture on the first bill.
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
