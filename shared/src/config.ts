/** Region every callable / trigger is deployed to. Client and functions must agree. */
// Must be the Firestore database's region: Firestore triggers only run in the database's own region.
export const FUNCTIONS_REGION = 'northamerica-northeast1'

/**
 * Local emulator ports. Must match the "emulators" block in firebase.json.
 * Used by the client (when VITE_USE_EMULATORS=true) and by the rules tests.
 */
export const EMULATOR_PORTS = {
  auth: 9099,
  firestore: 8080,
  functions: 5001,
  storage: 9199,
  hosting: 5000,
  ui: 4000,
} as const

/** Project id used for all local emulator runs ("demo-" prefix = never touches real resources). */
export const EMULATOR_PROJECT_ID = 'demo-dynamic-adventure'

/** Saved games (adventure documents, finished ones included) a player may keep. Enforced by createAdventure (M2). */
export const MAX_SAVES = 5
