/**
 * Prebuilt Gemini TTS voices (M8) and the rule that picks one for a character at spawn.
 *
 * Names and tone words are from the Gemini speech-generation docs (checked 2026-12-06,
 * https://aistudio.google.com/docs/speech-generation, "Voice options": 30 prebuilt voices). The
 * docs give one tone word per voice and no gender; the `pitch` column (lower / higher sounding)
 * follows Google Cloud's Chirp 3 HD list of the same voice names and was not checked against
 * the Gemini API itself. A wrong entry only means a character sounds a little off, never an
 * error. Pure data: no provider import, so the engine can choose a voice at spawn.
 */

export interface TtsVoice {
  name: string
  /** Tone word from the docs. */
  tone: string
  /** Lower- or higher-sounding voice (see the note above). */
  pitch: 'low' | 'high'
  /** Words in a character's description or voice style that suit this voice. */
  suits: readonly string[]
}

export const TTS_VOICES: readonly TtsVoice[] = [
  { name: 'Zephyr', tone: 'Bright', pitch: 'high', suits: ['bright', 'cheerful', 'sunny', 'young', 'hopeful'] },
  { name: 'Puck', tone: 'Upbeat', pitch: 'low', suits: ['upbeat', 'cheerful', 'jolly', 'merry', 'playful', 'trickster', 'cheeky'] },
  { name: 'Charon', tone: 'Informative', pitch: 'low', suits: ['informative', 'scholar', 'learned', 'measured', 'deep', 'sage'] },
  { name: 'Kore', tone: 'Firm', pitch: 'high', suits: ['firm', 'stern', 'commanding', 'strict', 'captain', 'confident'] },
  { name: 'Fenrir', tone: 'Excitable', pitch: 'low', suits: ['excitable', 'excited', 'manic', 'nervous', 'jittery', 'frantic', 'wild', 'fast'] },
  { name: 'Leda', tone: 'Youthful', pitch: 'high', suits: ['youthful', 'young', 'child', 'girl', 'innocent', 'curious'] },
  { name: 'Orus', tone: 'Firm', pitch: 'low', suits: ['firm', 'stern', 'guard', 'soldier', 'gruff', 'stoic', 'authoritative'] },
  { name: 'Aoede', tone: 'Breezy', pitch: 'high', suits: ['breezy', 'airy', 'carefree', 'dreamy', 'light'] },
  { name: 'Callirrhoe', tone: 'Easy-going', pitch: 'high', suits: ['easy-going', 'relaxed', 'laid-back', 'friendly', 'calm'] },
  { name: 'Autonoe', tone: 'Bright', pitch: 'high', suits: ['bright', 'clever', 'quick', 'sharp', 'eager'] },
  { name: 'Enceladus', tone: 'Breathy', pitch: 'low', suits: ['breathy', 'whisper', 'whispering', 'hushed', 'raspy', 'ghostly', 'eerie', 'sickly'] },
  { name: 'Iapetus', tone: 'Clear', pitch: 'low', suits: ['clear', 'precise', 'formal', 'robot', 'android', 'ai', 'clipped'] },
  { name: 'Umbriel', tone: 'Easy-going', pitch: 'low', suits: ['easy-going', 'relaxed', 'laid-back', 'drawl', 'lazy', 'slow'] },
  { name: 'Algieba', tone: 'Smooth', pitch: 'low', suits: ['smooth', 'silky', 'charming', 'suave', 'sly', 'oily', 'smug'] },
  { name: 'Despina', tone: 'Smooth', pitch: 'high', suits: ['smooth', 'silky', 'charming', 'velvet', 'sultry', 'sly'] },
  { name: 'Erinome', tone: 'Clear', pitch: 'high', suits: ['clear', 'precise', 'formal', 'crisp', 'computer', 'clinical'] },
  { name: 'Algenib', tone: 'Gravelly', pitch: 'low', suits: ['gravelly', 'gravel', 'gruff', 'rough', 'hoarse', 'growl', 'growling', 'grizzled', 'weathered'] },
  { name: 'Rasalgethi', tone: 'Informative', pitch: 'low', suits: ['informative', 'lecturing', 'pompous', 'professor', 'merchant', 'pitch'] },
  { name: 'Laomedeia', tone: 'Upbeat', pitch: 'high', suits: ['upbeat', 'bubbly', 'peppy', 'chirpy', 'sing-song', 'lively'] },
  { name: 'Achernar', tone: 'Soft', pitch: 'high', suits: ['soft', 'quiet', 'timid', 'shy', 'meek', 'fragile', 'sad'] },
  { name: 'Alnilam', tone: 'Firm', pitch: 'low', suits: ['firm', 'cold', 'menacing', 'threatening', 'villain', 'commanding', 'hard'] },
  { name: 'Schedar', tone: 'Even', pitch: 'low', suits: ['even', 'calm', 'monotone', 'flat', 'steady', 'patient'] },
  { name: 'Gacrux', tone: 'Mature', pitch: 'high', suits: ['mature', 'old', 'elderly', 'aged', 'crone', 'grandmother', 'wise', 'matron'] },
  { name: 'Pulcherrima', tone: 'Forward', pitch: 'high', suits: ['forward', 'bold', 'brash', 'blunt', 'loud', 'fierce'] },
  { name: 'Achird', tone: 'Friendly', pitch: 'low', suits: ['friendly', 'kind', 'warm', 'helpful', 'genial', 'hearty'] },
  { name: 'Zubenelgenubi', tone: 'Casual', pitch: 'low', suits: ['casual', 'street', 'slang', 'cocky', 'wisecracking', 'streetwise'] },
  { name: 'Vindemiatrix', tone: 'Gentle', pitch: 'high', suits: ['gentle', 'kind', 'caring', 'healer', 'nurse', 'tender', 'soothing'] },
  { name: 'Sadachbia', tone: 'Lively', pitch: 'low', suits: ['lively', 'energetic', 'boisterous', 'rowdy', 'animated'] },
  { name: 'Sadaltager', tone: 'Knowledgeable', pitch: 'low', suits: ['knowledgeable', 'wise', 'old', 'elderly', 'sage', 'wizard', 'hermit', 'mature'] },
  { name: 'Sulafat', tone: 'Warm', pitch: 'high', suits: ['warm', 'kind', 'motherly', 'comforting', 'welcoming', 'sweet'] },
]

export const TTS_VOICE_NAMES: readonly string[] = TTS_VOICES.map((v) => v.name)

export function isTtsVoice(name: string | null | undefined): name is string {
  return !!name && TTS_VOICE_NAMES.includes(name)
}

const LOW_WORDS = ['he', 'him', 'his', 'man', 'men', 'boy', 'male', 'king', 'lord', 'sir', 'father', 'brother', 'gentleman', 'prince', 'duke', 'monk', 'uncle', 'husband', 'son', 'mister', 'baritone', 'bass', 'deep']
const HIGH_WORDS = ['she', 'her', 'hers', 'woman', 'women', 'girl', 'female', 'queen', 'lady', 'madam', 'mother', 'sister', 'princess', 'duchess', 'nun', 'aunt', 'wife', 'daughter', 'miss', 'witch', 'priestess', 'matron', 'crone', 'grandmother', 'soprano']

export interface VoiceTraits {
  name: string
  description?: string
  voiceStyle?: string
  personality?: string
  species?: string
  spritePrompt?: string
}

function words(text: string | undefined): string[] {
  return (text ?? '').toLowerCase().split(/[^a-z-]+/).filter(Boolean)
}

/** Small stable string hash (FNV-1a), for deterministic tie-breaks. */
function hash(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h
}

/**
 * The voice that suits a character, chosen once at spawn and stored on `character.voice.ttsVoice`
 * so it never changes. Deterministic (no dice, so the RNG sequence is untouched):
 *   1. lower or higher voice from words such as he/she, man/woman, king/queen (voice style
 *      counts double); a tie allows both;
 *   2. the best match between the voice's `suits` words and the voice style (×3), personality
 *      (×2) and description (×1);
 *   3. ties are broken by a hash of the name, so two similar characters rarely share a voice.
 */
export function pickVoice(traits: VoiceTraits): string {
  const style = words(traits.voiceStyle)
  const personality = words(traits.personality)
  const described = [...words(traits.description), ...words(traits.species), ...words(traits.spritePrompt)]
  const count = (list: string[], vocab: readonly string[]) => list.filter((w) => vocab.includes(w)).length
  const low = 2 * count(style, LOW_WORDS) + count(described, LOW_WORDS) + count(personality, LOW_WORDS)
  const high = 2 * count(style, HIGH_WORDS) + count(described, HIGH_WORDS) + count(personality, HIGH_WORDS)
  const pitch = low > high ? 'low' : high > low ? 'high' : null
  const pool = TTS_VOICES.filter((v) => !pitch || v.pitch === pitch)
  const score = (v: TtsVoice) => 3 * count(style, v.suits) + 2 * count(personality, v.suits) + count(described, v.suits)
  const best = Math.max(...pool.map(score))
  const tied = pool.filter((v) => score(v) === best)
  return tied[hash(traits.name.toLowerCase()) % tied.length]!.name
}
