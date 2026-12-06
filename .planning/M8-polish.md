# M8 — polish

Read `.planning/README.md` first for decisions, architecture and protocol.

## Scope

**M8 — TTS, hardening, docs.** Optional Gemini TTS auto-read for character lines (toggle, cached
audio per line hash); rate limiting and quota messages; error and retry states; rewrite
`README.md` with setup, emulator and deploy instructions; full end-to-end emulator run.

## Handoff

### Built

**Voices (TTS)**
- Server: `speakLine` callable (`functions/src/callables/speech.ts`) reads the line from the stored log
  (`shared/src/speech.ts` `spokenLines`; never client text), picks the character's stored voice + style (or the preset's
  narrator), and calls `synthesiseClip` (`functions/src/tts/clip.ts`): global cache `ttsClips/{sha256(version, model,
  voice, style, text)}`, claim/wait for concurrent requests, daily units (`quota.tts`, all-or-nothing, refunded on
  failure), WAV → 48 kbit/s MP3 (`functions/src/tts/encode.ts`, `@breezystack/lamejs`), public immutable file
  `assets/tts/{id}.mp3`. Results: `ready` (url, cached) / `daily_limit` (resetsAtMs) / `unavailable`. MockGemini returns
  an audible beep per word.
- Voice choice: `pickVoice` (`shared/src/game/voices.ts`) once at spawn in the engine → `character.voice.ttsVoice`
  (pitch words → low/high pool, keyword fit, name-hash tie-break). Details and costs in NOTES-FOR-USER (M8).
- Client: `useVoiceReader` (new lines in order, narration first if on, skips action entries and lines already on screen
  at open; a brand-new adventure's opening is read), `SpeechQueue` (lookahead 2, skip failures, stop on limit, `retain`
  on room change), per-bubble play/stop, `SoundMenu` in the game header (character voices, narration, mute, stop; amber
  dot + calm note when the daily cap is reached).

**Player settings module (for M9)**
- Schema/defaults: `shared/src/settings.ts` (`PlayerSettingsSchema`, `DEFAULT_SETTINGS` = voices on, narration off,
  not muted, volumes 1; `normaliseSettings`, `SettingsPatchSchema`, `applySettingsPatch`).
- Storage: `users/{uid}/private/settings` (owner read; no client writes), written by `updateSettings({ patch })` →
  `{ settings }` (`functions/src/callables/settings.ts`).
- Client API: `<SettingsProvider uid>` (in `App.tsx`) and `useSettings()` → `{ settings, ready, error, update(patch) }`
  (`src/settings/`). `update` is optimistic, rolls back with `error` on failure; settings cached in localStorage
  `fyoa.settings.<uid>`. To add a setting: add a field with a default to the schema section (or a new section), then use
  `settings.<section>.<field>` and `update({ <section>: { <field>: value } })`. No migration needed: missing fields fall
  back to defaults.
- Audio: `src/lib/audio/engine.ts` `audioEngine` (channels by name; `channel('music').play(url, { loop, fadeInMs })`,
  `stop(fadeOutMs)`, `setVolume`; master mute/volume via `setMaster`; `installUnlock` on the first gesture).
  `src/settings/AudioBridge.tsx` syncs settings → engine.

**Hardening**
- Rate limits: `enforceRateLimit(uid, name)` (`functions/src/game/store.ts`, token buckets `users/{uid}.rate`,
  `RATE_LIMITS` in `config/limits.ts`) at the start of every callable except `ping`; `resource-exhausted` with
  `{ reason: 'rate_limited', retryAfterMs }`. `RATE_LIMITS=off` env for the integration suite.
- Quota messages carry `resetsAtMs`; client shows UTC wait and local time (`src/lib/errors.ts`).
- Stuck states: abandoned turn lock → released after `TURN_LOCK_TTL_MS` and the client says the action didn't finish;
  stale `pending` / `generating` assets re-queued free via `retryAsset` (`images/lifecycle.ts` `requeue`); waiting
  children of failed parents fail.
- Client: `ErrorBoundary`, `OfflineBanner` (`useOnline`), listener error states, retry on saves / recap / postcard,
  sign-in redirect fallback (`src/auth/signIn.ts`), focus traps in dialogs (`src/lib/focusTrap.ts`), log paging
  ("Show earlier entries", `LOG_PAGE` 40), lazy `GameScreen` / `NewGameScreen` / `EndingFlow`, lazy item icons,
  reduced-motion CSS, PWA manifest + icons + meta, saves-grid empty slots no longer stretch, Storage SDK dropped.
- `expectedTurn` is required. Rules: settings doc + M8 rule tests (13). `firebase.json`: security + cache headers,
  hosting predeploy `npm run build:web`; validated against the firebase-tools 15.34.1 schema.
- E2E fixes: SDK "[429]" suffix stripped from messages; "You fell" / fight-over dismissal persisted per adventure;
  phone header decluttered (log toggle icon, autosave text from `sm`).

**Docs**: `README.md` rewritten; NOTES-FOR-USER has a "Start here" section (go-live steps, never verified live,
defaults table, known gaps) and an M8 section.

### Known gaps left

App Check; enforced full CSP (report-only now); Storage cleanup of unused pictures/clips; service worker/offline mode;
cross-adventure double-craft race (harmless); `ping` unthrottled; enemy HP plates 22 px tall; voice pitch tags unverified;
M9 settings screen and music. Full list: NOTES-FOR-USER "Known gaps".

### Verification

- `npm run build`, `npm run lint` (0 warnings), `npm test` (client+shared 291 tests, functions 119), `npm run test:rules`
  (13), `npm run test:integration` (44 tests; 4 runs, all green). Bundle: firebase 566 kB (171 kB gzip), GameScreen
  97 kB, EndingFlow 27 kB and NewGameScreen 3 kB split out. `dist/` contains only the Firebase web API key.
- `firebase.json` validated against the firebase-tools 15.34.1 JSON schema; `firebase deploy --dry-run` needs a real
  project (Service Usage API call), so it was only tried against the non-existent demo project, where it stops there.
- Browser E2E on the emulators (Playwright, Chromium with `--autoplay-policy=user-gesture-required`) at 390×844 touch
  and 1920×1080: offline banner + recovery, create, bubbles, voice played after the first tap (MP3 from `speakLine`, a
  cache hit for the second player), bubble play/stop, reply, sound menu (voices off → no `speakLine` calls, no bubble
  button; on again), hotspots, pick up, item use on a hotspot (dice card), crafting, appearance change, room scar, combat,
  death + Get up, reload, 25+ turns to a victory, end screen + stats, postcard PNG (1080×1920 / 1920×1080), rename,
  postcard from the saves, delete with focus inside the dialog. No console errors, no problems in the final runs.
  The demo storyteller answers in ~1 s, so the script hit the turn rate limit 10–22 times per run, saw the friendly
  message and retried, as a person would. Script: scratchpad `pw/m8.mjs` (not in the repo).
- Regressions found and fixed in the drive: "[429]" suffix on messages, "You fell" reappearing after a reload, crowded
  phone header after the speaker button was added.

