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

**Status: done** (commit on `build/find-your-own-adventure`). `npm run build`, `npm run lint`, `npm test` pass.

**Layout**
- `src/` — React client (strict TS). `firebase.ts` exports `app, auth, db, storage, functions, usingEmulators`
  and connects every SDK to the emulators when `VITE_USE_EMULATORS === 'true'`. Auth: `auth/authContext.ts`
  (`useAuth()`, plain `AuthUser`), `auth/AuthProvider.tsx` (Google popup only), `auth/AuthGate.tsx`,
  `auth/SignInScreen.tsx`, `components/UserMenu.tsx` (name, avatar, sign out). `api.ts` holds typed callable
  wrappers that validate responses with the shared zod schemas; add one function per callable there.
  `components/ServerStatus.tsx` is the M0 "Ping server" button — remove once real screens exist.
  Test helper: `src/test/renderWithAuth.tsx` renders UI with a fake auth state (no Firebase).
- `shared/` — npm workspace `@adventure/shared`, pure TS (no Firebase/Node/React/Gemini imports; an oxlint
  `no-restricted-imports` override enforces it; tsconfig has `types: []`, `lib: ES2023`). Exports point at
  `src/index.ts` (no build step). Contains `config.ts` (`FUNCTIONS_REGION = 'us-central1'`, `EMULATOR_PORTS`,
  `EMULATOR_PROJECT_ID`), `firestore.ts` (`COLLECTIONS`, `ADVENTURE_SUBCOLLECTIONS`, `OWNER_FIELD = 'ownerUid'`,
  `paths.*`), `api.ts` (`CALLABLES`, `PingRequestSchema`/`PingResponseSchema`). Put M1's rules engine here.
- `functions/` — standalone npm package (own `package.json` + lock, **not** a workspace), Node 22, ESM,
  firebase-functions 7 (v2 API), firebase-admin 14, @google/genai 3.7, zod 4. `src/index.ts` imports
  `./globalOptions` first (region + maxInstances 10), then re-exports functions. `src/callables/util.ts` has
  `requireAuth(request)` and `parseInput(schema, data)` (→ `unauthenticated` / `invalid-argument`).
  `src/callables/ping.ts` is the auth-required sample callable.
- Rules: `firestore.rules` (owner reads `adventures/{id}` via `resource.data.ownerUid` and all subcollections via
  `get()` of the parent; signed-in users read `assets`, `recipes`; everything else incl. `users/*` denied; no
  client writes), `storage.rules` (public read `assets/**`, no writes), `firestore.indexes.json` (empty).
  Rules tests in `tests/rules/rules.test.ts`, run with `npm run test:rules` (needs Java — not run yet).

**Why this workspace arrangement**: `firebase deploy --only functions` uploads only `functions/` and Cloud
Build runs `npm install` there, so `functions/package.json` must not reference a local workspace package.
Functions therefore stays a standalone package and imports shared via a tsconfig path
(`@adventure/shared` → `../shared/src/index.ts`); `functions/build.mjs` (esbuild) bundles shared into
`functions/lib/index.js` and keeps only `functions/package.json` dependencies external. `firebase.json` has a
functions `predeploy` that runs that build, and ignores `src/` on upload. The client gets shared through the
root npm workspace symlink. Note: shared's `zod` import resolves to `functions/node_modules/zod` at runtime
(externalised), so keep the zod version in `functions/package.json` in step with `shared/package.json`.
Any new runtime dependency used by shared code must also be added to `functions/package.json`.

**Importing shared**: `import { paths, OWNER_FIELD } from '@adventure/shared'` — same specifier in client,
functions, tests. New shared modules must be re-exported from `shared/src/index.ts`.

**Scripts (root)**: `npm install` (postinstall also installs `functions/`), `dev`, `dev:emulators`
(`vite --mode emulator`, loads committed `.env.emulator`: demo project, emulators on), `build` (typecheck all
four tsconfigs → vite build → functions bundle), `typecheck`, `lint` (oxlint, warnings fail), `test`
(vitest projects `client` [jsdom] + `shared` [node], then `functions` vitest), `test:rules`, `emulators`
(all emulators, project `demo-dynamic-adventure`), `emulators:nojava` (auth, functions, hosting),
`build:functions`. The functions emulator serves `functions/lib`; re-run `npm run build:functions` (or
`npm --prefix functions run build:watch`) after changing functions code.

**Gemini**: `functions/src/gemini/` — `types.ts` (`GeminiProvider` with `generateText` [messages, system,
JSON-Schema function declarations, `toolMode` auto/any/none, `allowedFunctionNames`, `responseJsonSchema`],
`generateImage`, `editImage`, `textToSpeech` → always WAV), `real.ts` (`RealGemini`, `models.generateContent`
on @google/genai; takes `{ apiKey }` or an injected `{ client }` for offline tests), `mock.ts` (`MockGemini`),
`index.ts` (`getGemini()`, `getMockGemini()`, `setGeminiProvider()`, `resolveProviderKind()`).
Selection: `GEMINI_PROVIDER=mock|real`; unset → mock inside the Functions emulator, real when deployed.
functions vitest sets `GEMINI_PROVIDER=mock`. Functions that call Gemini must declare
`secrets: GEMINI_SECRETS` (`config/secrets.ts`, `defineSecret('GEMINI_API_KEY')`) and call `getGemini()` inside
the handler. Tool parameters are plain JSON Schema → use `z.toJSONSchema(zodSchema)` from M1's schemas.
For multi-turn function calling, append `{ role: 'model', parts: response.modelParts }` (keeps Gemini 3 thought
signatures) followed by a user message with `functionResponse` parts.
MockGemini in tests:
```ts
const mock = getMockGemini().reset()
mock.queueText(MockGemini.toolCalls([{ name: 'move', args: { exit: 'north' } }]), MockGemini.textReply('You go north.'))
mock.queueImage(new Error('quota'))          // entries: response | (req, n) => response | Error
mock.setTextHandler((req) => MockGemini.textReply('fallback'))
// ... run code under test ...
expect(mock.calls.text[0]?.tools?.map((t) => t.name)).toContain('move'); expect(mock.pending().text).toBe(0)
```
Defaults are deterministic: text echoes `[mock] <last user text>` with no tool calls; images are 16x16 PNGs
coloured by a prompt hash (transparent border if the prompt mentions sprite/character/item/transparent); edits
hash prompt + source; TTS is silent 24 kHz WAV. `media.ts` exports `solidPng`, `pcmToWav`, `sha256`.

**Model ids** (`functions/src/config/models.ts`, checked 2026-12-06 on ai.google.dev → aistudio.google.com/docs):
text `gemini-3.8-flash` (stable, free tier), textLite `gemini-3.5-flash-lite`, image + imageEdit
`gemini-nano-banana-2.1` (docs' recommended generate/edit model; no free tier, ~$0.034/1K image), tts
`gemini-3.8-flash-lite-tts` (voice `Kore`). The image docs say nothing about transparent output → M3 should
expect to chroma-key. The docs' examples now use the Interactions API (`ai.interactions.create`); we use
`models.generateContent`, still present and undeprecated in SDK 3.7 — only `real.ts` would change.

**Verified**: build/lint/tests; functions bundle loads and reports region us-central1; Auth + Functions +
Hosting emulators start; Google IdP sign-in against the Auth emulator then `ping` over HTTP (unauthenticated →
UNAUTHENTICATED, bad input → INVALID_ARGUMENT, valid → result); headless Chromium drove the real app
(`dev:emulators`): sign-in screen → emulator Google popup → signed in as user → Ping server → sign out.
**Not verified**: Firestore and Storage emulators and `npm run test:rules` (Java missing); any real Gemini call
(by design — `real.ts` is tested only against a fake SDK client, so the model ids and request shapes for the new
models are unconfirmed live); `firebase deploy` (not run).
