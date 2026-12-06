# M0 — foundations

Read `.planning/README.md` first for decisions, architecture and protocol.

## Scope

**M0 — Foundations.** Convert scaffold to TypeScript (`src/firebase.js` → `firebase.ts`, `App.tsx`);
add `functions/` and `shared/` workspaces; emulator config in `firebase.json` (auth, firestore,
functions, storage, hosting); Firestore + Storage rules; Google sign-in screen and auth gate;
vitest; Gemini wrapper with a `MockGemini` provider selected by env for tests; `models.ts`.
*Done when:* `npm run build`, `npm run lint`, `npm test` pass; emulators start; sign-in works in
the Auth emulator.

## Handoff

_Not started._
