# M9 — character theme music and player settings

Read `.planning/README.md` first for decisions, architecture and protocol.

## Scope

**Character themes (on by default).** Each named, recurring character gets a short instrumental
theme generated once with Google's Lyria clip model through the same Gemini key and provider
wrapper, cached globally, stored in Storage, and referenced by the character's `themeSongUrl`.
The theme plays, faded in, whenever the player meets that character again, and fades out when
they leave. Minor characters (unnamed enemies, vermin) get no theme. Code enforces a per-adventure
cap and a per-player daily cap; over a cap the game simply stays quiet. Mobile browsers only allow
audio after a tap, so playback starts after the first interaction. Themes never block a turn.

**Settings screen.** Most player-facing behaviour is configurable in one settings screen, reachable
from the saves screen and in-game, saved per player and applied across devices:
- Audio: master volume and mute; character themes on/off and volume; voice (TTS) on/off for
  characters and for narration, and volume; stop audio when the app is in the background.
- Display: text size, reduced motion, story panel opacity, show dice results, show the tension
  meter, hotspot reveal style (hidden until tapped, or always outlined).
- Play: confirmations for dropping items, auto-scroll of the story log, default preset.
- Cost-related toggles that only reduce spending (never raise server caps): character themes,
  voice, automatic wounded sprites, scar and appearance image edits.
Server-side caps and rules stay in code; settings can only switch optional generation off or
change presentation. Defaults: themes on, character voice on (user decision, 2026-12-06), narration voice off,
everything else as currently shipped.

*Done when:* tests cover theme caching, caps, the named-character rule and settings persistence;
the browser drive shows a theme starting on a second meeting, and each setting taking effect, at
390×844 and 1920×1080.

## Handoff

Done 2026-12-06 on `build/find-your-own-adventure`. Never pushed or deployed; no real Gemini or Lyria call was made.

### What was built

**Themes, server**
- `shared/src/music.ts`: `themeEligibility`, `hasProperName` (+ `GENERIC_NAME_WORDS`), `involvementOf`,
  `themeRequestCandidates`, `ThemeDocSchema`. Character gets `themeId` (next to the old `themeSongUrl`); adventure gets
  `themesRequested`.
- `functions/src/gemini`: `generateMusic` on the provider. Real: Interactions API (`interactions.create({ model, input })`,
  reads `output_audio`, falls back to `steps[]` blocks), unit-tested against a fake client. Mock: a deterministic 4–5 s
  pentatonic WAV whose key, tempo, timbre and melody come from a hash of the prompt.
- `functions/src/config/models.ts`: `MODELS.music = 'lyria-3-clip-preview'`, doc URLs and facts checked 2026-12-06,
  `MUSIC_PRICE_PER_CLIP_USD`, `MUSIC_OUTPUT` (64 kbit/s mono, 30 s cap).
- `functions/src/music/prompt.ts`: prompt built in code from role, hostility, trust tier, species, personality and look
  (the name is removed), "Instrumental only, no vocals" first, plus the preset's `musicStyle` (in `game/prompts.ts` next to
  the art styles). Cache key: sha256 of (pipeline version, model, normalised prompt, normalised style).
- `functions/src/music/prepare.ts` `planThemes`: called inside the takeTurn and playerAction transactions (reads first,
  `apply` writes later). Decides per theme id: ready → URL; busy → id only; failed/stuck → re-queue; missing → new pending
  doc if the caps allow. Does nothing (not even a read) when the player switched themes off.
- `functions/src/music/job.ts` + `trigger.ts` (`generateTheme` on `themes/{id}`): idempotent claim (pending → generating
  with a token), bounded attempts, stuck claims recovered, encode (`music/encode.ts`: mpg123-decoder WASM decode, LAME
  re-encode; the original is kept if smaller or undecodable), saved at `assets/themes/{id}.mp3` with immutable cache headers.
- Quota `users/{uid}.quota.music`; `getAllowances` callable (read-only counters, so `users/{uid}` stays server-only).
- Rules: `themes/{id}` readable when signed in, never writable by clients; rules tests added.

**Settings**
- `shared/src/settings.ts`: sections audio, voice, music, display, play, generation; strict zod patch schema (unknown keys
  rejected), field-by-field normalisation (old docs get defaults), `resetPatch`, `drawOptionsOf`.
- Engine `DrawOptions` (`shared/src/game/context.ts`): with wounded looks / room changes / character changes off, the
  engine records the change as text (clamp reason "the player switched … picture edits off") and queues no paid edit.
  takeTurn and playerAction load the settings and pass them in.
- Client: `src/screens/SettingsScreen.tsx` (`#/settings`, `#/settings/from/<adventure>`), controls in
  `src/components/settings/controls.tsx`, gear in `AppHeader`, "Character themes" switch and "All settings" link in the
  in-game sound panel. Settings applied by `DisplayBridge` (text size, reduce motion), `AudioBridge` (volume, mute,
  background pause), StoryLog (dice, auto-scroll), ProgressCue (tension), ItemPanel (confirm drop), HotspotLayer (always
  outlined), GameScreen (panel opacity), NewGameScreen (default preset). Saves are sent one at a time; changes made
  meanwhile are merged into one follow-up save; the screen shows "Saving…".

**Playback, client**
- `src/lib/audio/themePlayer.ts`, a state machine over the engine's music channel; engine gained `duck`, end fade,
  `suspend/resume`, `setSuspended`. `src/hooks/useThemeMusic.ts` feeds it; `useThemes.ts` listens to pending theme docs.

### Decisions
- **Eligibility**: bosses and merchants always; npcs/allies only with a proper name; enemies only with a proper name and
  only after they talked. A proper name is a capitalised word that is not a title, a descriptive or job word, or the
  species ("Weary Traveller", "Pit Champion", "Shadow Lurker" get nothing).
- **When requested**: at the first real interaction (they speak, are addressed or examined, trust changes, trade, fight),
  not at spawn; bosses at spawn. Background characters cost nothing, and the theme is usually ready by the next meeting.
  Present characters with an unresolved theme are re-checked at every save (backfills `themeSongUrl`, re-queues failures).
- **Playback rules**: a meeting starts when a character is in the room; the theme fades in, plays twice, fades out over
  the last 3 s, then the room stays quiet until the cast changes. Leaving fades out (1.5 s); meeting them again (other room,
  later session) plays again. Still generating at the first meeting: starts when ready if they are still there. One track:
  boss > the one who just spoke > merchant/ally/npc > enemy, ties by who was met first; only a boss-sized jump (+2)
  interrupts, after a fade. Fights: only fighters' themes; a friendly theme fades and is not replayed after. Voices duck
  music to 30 %. Nothing before the first gesture, when muted, themes off, or on the end screen. Background: the engine
  pauses everything (setting, default on). Turns never wait for music.
- **Caps**: 10 new themes per player per day, 5 per adventure, 3 attempts then a 6 h cooldown. Over a cap: no theme.
- **Costs**: $0.04 per clip, no free tier; worst case $0.40 per player per day, $0.20 per adventure; cache hits free.

### Verification
- `npm run build`, `npm run lint`, `npm test` (client+shared 354, functions 138), `npm run test:rules` (15),
  `npm run test:integration` 3× (54 each, M9 file has 10 tests): all pass.
- Browser drive (`pw/m9.mjs` in the session scratchpad) at 390×844 (touch) and 1920×1080, no problems, no console errors.
  First run of the day generated Quill's theme (started ~2 s after he appeared, quota music 1); later runs were cache hits
  (started at once, quota 0). Checked via `window.__fyoaThemes` (emulator builds only), `HTMLMediaElement.play` calls and
  network: theme MP3 fetched from `assets/themes`, played exactly twice, music ducked to 0.3 under a voice line, stopped on
  leaving, played again on return, stopped at once when switched off, nothing before the first gesture after a reload and
  started on the first tap, engine suspended/media paused when the page was hidden. Every setting changed, survived a
  reload with local storage cleared (server copy), took effect in game (20 px root font, `data-motion=reduce`, panel 60 %,
  no tension bars, hotspots outlined without the Look button, music volume 0.3, Noir preselected, room change told in text
  without a redraw), and Reset to defaults restored everything.
- Fixed from the browser run: the theme player subscribed in its constructor, and React StrictMode's mount/unmount/mount
  disposed the live subscription (no ducking, no start after unlock) — now `connect()` in an effect; concurrent settings
  saves timed out on the emulator's transaction lock — now serialised and merged; hotspot labels overlapped when all were
  shown at large text — now short labels within their box, placed clear of the room name chip; "Horror-lite" overflowed its
  button — the preset picker uses two rows on phones.

### Not verified / left open
- Everything Lyria live (request shape, real MP3 decode, vocals despite the prompt, latency, preview rate limits, the
  Interactions API's server-side storage default). Audio was never heard; headless Chromium is silent.
- The end-screen silence and fight filtering are unit-tested only (not driven in the browser).
- In the emulator, concurrent callables that touch the same rate-limit doc (`users/{uid}`) can take seconds; production
  Firestore should not, but it was not measured.
- In dev (StrictMode) the settings screen calls `getAllowances` twice on open; production calls it once.
