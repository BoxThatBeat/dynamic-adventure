import { getApps, initializeApp, type App } from 'firebase-admin/app'
import { getFirestore, type Firestore } from 'firebase-admin/firestore'

/**
 * Admin SDK access. Initialised lazily so unit tests that never touch Firestore don't need
 * credentials. In the emulator (and in `firebase emulators:exec`) FIRESTORE_EMULATOR_HOST /
 * FIREBASE_STORAGE_EMULATOR_HOST route everything to the local emulators.
 * Looks for the *default* app by name: the Functions runtime may already have registered
 * other (named) apps, e.g. in Firestore triggers.
 */
export function adminApp(): App {
  return getApps().find((a) => a.name === '[DEFAULT]') ?? initializeApp()
}

export function db(): Firestore {
  return getFirestore(adminApp())
}
