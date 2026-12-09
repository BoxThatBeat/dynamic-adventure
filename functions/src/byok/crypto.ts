import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { defineSecret } from 'firebase-functions/params'

/**
 * Application-level encryption of players' own Gemini API keys (M18), on top of Firestore's own
 * encryption at rest: AES-256-GCM, a fresh random 96-bit IV per record, the player's uid (and a
 * version tag) as additional authenticated data, so a record copied to another player's document
 * does not decrypt. The 32-byte key comes from the Functions secret `BYOK_ENCRYPTION_KEY`
 * (base64), set once by the owner:
 *
 *   openssl rand -base64 32 | firebase functions:secrets:set BYOK_ENCRYPTION_KEY --data-file=-
 *
 * Only functions that encrypt or decrypt declare it (BYOK_SECRET_NAME in their `secrets`).
 */

/** Name of the secret, for the `secrets` option of the functions that need it. */
export const BYOK_SECRET_NAME = 'BYOK_ENCRYPTION_KEY'

/** Module-private: read only through `encryptionKey()` below. */
const byokSecret = defineSecret(BYOK_SECRET_NAME)

export const BYOK_ALGORITHM = 'aes-256-gcm'
export const BYOK_RECORD_VERSION = 1

/**
 * Used only inside the Functions emulator when the secret is not set (local play and the browser
 * e2e suite run with zero setup, like the guest-list bypass). It is derived from a public string
 * in this file, so it protects nothing: never used outside the emulator (FUNCTIONS_EMULATOR is
 * never "true" in a deployed function).
 */
const EMULATOR_ONLY_KEY = createHash('sha256').update('dynamic-adventure: emulator-only BYOK key, public, NOT a secret').digest()

export class ByokConfigError extends Error {
  override readonly name = 'ByokConfigError'
}

/** Decode and check a base64 key: exactly 32 bytes. */
export function parseEncryptionKey(b64: string): Buffer {
  const key = Buffer.from(b64.trim(), 'base64')
  if (key.length !== 32) throw new ByokConfigError(`${BYOK_SECRET_NAME} must be 32 random bytes, base64-encoded (got ${key.length} bytes)`)
  return key
}

type Env = Record<string, string | undefined>

/** The encryption key for this invocation (the secret; the public fallback only in the emulator). */
export function encryptionKey(env: Env = process.env): Buffer {
  const raw = (env === process.env ? byokSecret.value() : env[BYOK_SECRET_NAME]) ?? ''
  if (raw.trim()) return parseEncryptionKey(raw)
  if (env.FUNCTIONS_EMULATOR === 'true') return EMULATOR_ONLY_KEY
  throw new ByokConfigError(`${BYOK_SECRET_NAME} is not set (firebase functions:secrets:set ${BYOK_SECRET_NAME})`)
}

/** The encrypted part of a `byokKeys/{uid}` record (all base64). */
export interface SealedKey {
  v: number
  alg: typeof BYOK_ALGORITHM
  iv: string
  ct: string
  tag: string
}

const aad = (uid: string, v: number) => Buffer.from(`byok:v${v}:${uid}`, 'utf8')

export function sealKey(plaintext: string, uid: string, key: Buffer = encryptionKey()): SealedKey {
  if (!uid) throw new Error('sealKey needs the owner uid')
  const iv = randomBytes(12)
  const cipher = createCipheriv(BYOK_ALGORITHM, key, iv)
  cipher.setAAD(aad(uid, BYOK_RECORD_VERSION))
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return { v: BYOK_RECORD_VERSION, alg: BYOK_ALGORITHM, iv: iv.toString('base64'), ct: ct.toString('base64'), tag: cipher.getAuthTag().toString('base64') }
}

/** Throws if the record was tampered with, belongs to another uid, or the encryption key differs. */
export function openKey(sealed: SealedKey, uid: string, key: Buffer = encryptionKey()): string {
  if (sealed.v !== BYOK_RECORD_VERSION || sealed.alg !== BYOK_ALGORITHM) throw new Error(`unknown key record version ${String(sealed.v)}`)
  const decipher = createDecipheriv(BYOK_ALGORITHM, key, Buffer.from(sealed.iv, 'base64'))
  decipher.setAAD(aad(uid, sealed.v))
  decipher.setAuthTag(Buffer.from(sealed.tag, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(sealed.ct, 'base64')), decipher.final()]).toString('utf8')
}
