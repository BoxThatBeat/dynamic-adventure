import { defineSecret } from 'firebase-functions/params'

/**
 * Gemini API key. Set with `firebase functions:secrets:set GEMINI_API_KEY`.
 * For local emulator runs against the real API, put GEMINI_API_KEY=... in
 * functions/.secret.local (gitignored) and set GEMINI_PROVIDER=real.
 */
export const geminiApiKey = defineSecret('GEMINI_API_KEY')

/** Pass as `secrets: GEMINI_SECRETS` on every function that calls Gemini. */
export const GEMINI_SECRETS = [geminiApiKey]
