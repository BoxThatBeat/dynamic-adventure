# Notes for the user

Running list of assumptions, deviations and things that need your attention. Appended by each milestone.

- (setup) Java was not installed when the build started, so the Firestore emulator could not run. Milestones note where emulator integration tests were skipped or replaced by fakes.

## M0 — foundations

- **Model ids** (in `functions/src/config/models.ts`, looked up 2026-12-06 in the official docs, which now redirect from ai.google.dev to aistudio.google.com/docs): text `gemini-3.8-flash`, cheap text `gemini-3.5-flash-lite`, images/edits `gemini-nano-banana-2.1`, TTS `gemini-3.8-flash-lite-tts`. Text and TTS models have a free tier; **no image model has a free tier** (~$0.034 per 1K image for Nano Banana 2.1), so image generation will cost money once live. None of these were called for real.
- The Gemini docs' code examples now use the newer Interactions API (`ai.interactions.create`). The wrapper uses `ai.models.generateContent`, which is still in the SDK (v3.7) and not deprecated. If a model rejects generateContent at the live smoke test, only `functions/src/gemini/real.ts` needs changing.
- The image docs do not mention transparent output, so expect M3 to generate sprites on a chroma colour and key them out with `sharp`.
- Local emulators run under the project id `demo-dynamic-adventure` (`npm run emulators`, `npm run dev:emulators`), so local runs can never touch the real project, and you need neither a login nor `.env.local` for them. The committed `.env.emulator` holds only dummy values.
- Gemini calls go to `MockGemini` automatically inside the Functions emulator. To try the real API locally: put `GEMINI_API_KEY=...` in `functions/.secret.local` (gitignored) and start the emulators with `GEMINI_PROVIDER=real`.
- Without Java, use `npm run emulators:nojava` (auth, functions, hosting). The Firestore/Storage emulators and the rules tests (`npm run test:rules`) have **not run yet**. Run them once Java (JDK 21+) is installed.
- Security rules follow the plan: clients read their own adventures (owner field `ownerUid`) and their subcollections, signed-in users read `assets` and `recipes`, Storage `assets/**` is public-read, and nothing is client-writable. `users/{uid}` is not client-readable. If you later want the UI to show quota counters straight from Firestore, that needs a one-line rule change.
- `functions/` is a standalone npm package, not a workspace. This is deliberate: `firebase deploy` uploads only that folder. Shared code is bundled into `functions/lib` by esbuild in the functions `predeploy` step. A root `npm install` installs `functions/` too, through a postinstall script.
- npm on this machine did not run dependency install scripts (it reports "install scripts not yet covered by allowScripts" for esbuild, protobufjs and @firebase/util). Everything works without them, but you can approve them with `npm install-scripts approve <pkg>` if you prefer.
- TypeScript is pinned to 6.0.x rather than 7.x (the new native compiler) to keep tool compatibility. The functions emulator warns that it uses host Node 24 instead of 22. That is harmless locally, and the deploy runtime is `nodejs22`.
- `README.md` is still the Vite template. M8 rewrites it.
