import { getApp, getApps, initializeApp } from 'firebase-admin/app'
import { getFirestore, type Firestore } from 'firebase-admin/firestore'

/**
 * Admin SDK access. Initialised lazily so unit tests that never touch Firestore don't need
 * credentials. In the emulator (and in `firebase emulators:exec`) FIRESTORE_EMULATOR_HOST
 * routes everything to the local Firestore emulator.
 */
export function db(): Firestore {
  const app = getApps().length ? getApp() : initializeApp()
  return getFirestore(app)
}
