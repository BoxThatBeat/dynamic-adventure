# Notes for the user

## Start here

The game is complete through M9 (the last milestone) and has only run on the local emulators, with the mock Gemini
provider and (2026-12-06) the real Gemini API: see "Real-model smoke test" at the end. The README (`README.md`) has the full setup, deploy checklist, smoke test and cost table; this section is the
short version. The per-milestone notes below are the history of decisions; notes that no longer apply are marked **(obsolete)**.

Playtest round 2 (`.planning/ROUND2-plan.md`) is built through **M14** (2026-12-08, not deployed): adventures are now about
twice as long (50–80 turns, at least 10 places before the finale), every act owes fights and the story owes a trader, and
rooms offer 3–5 things to look at. Saves made before M13 keep the old, shorter pacing. Pictures per long adventure: about
72 (≈ $2.45); the daily picture cap went from 60 to 100 so one long adventure fits. Details: section "M13" at the end.
**M14** (2026-12-08, not deployed): the opening is read on the loading screen with a Start playing button, nothing (fight
controls, numbers, the end screen) shows before its scene, bubbles wait for their voice, dialogue is never cut off, and
character themes are a 3-second sting played once, written for each character. Details: section "M14" at the end.
**M15** (2026-12-08, not deployed): the postcard is gone. A finished adventure has a **Storybook** button (end screen
and saves list): one text call retells the adventure in passages with the picture of every place you saw between them,
stored so reopening it is free. No new pictures are drawn. Deploy note: the new callable `getStorybook` needs the public
invoker binding like the others. Details: section "M15" at the end.
Playtest round 3 (`.planning/ROUND3-plan.md`): **M16** (2026-12-09, not deployed) gives phones their own layout: the
scene fills the screen, a Story button slides up a full-screen transcript with everything else, tapping the picture
shows what can be tapped, and a tapped highlight puts its words in the input. Tablets and desktops are unchanged.
Details and the decisions you may want to change: section "M16" at the end.
**M17** (2026-12-09, not deployed): every adventure keeps its own pictures, voices, themes and recipes (under
`adventures/{id}/…` and `media/{uid}/{id}/…` in Storage), readable only by its owner, and deleting an adventure deletes
all of it. Nothing is shared between adventures any more, so there are no cross-adventure cache hits (cost notes
updated). Old saves keep reading the old global media; `npm run legacy-media` (dry run unless `--apply`) removes what no
save uses. The new-adventure screen has an art-style dropdown ("Default" changes nothing). Owed fights and the owed trader
are written by the storyteller in a dedicated call; the stock foes and pedlars are gone. Deploy note: the two triggers
moved to new paths. Details: section "M17" at the end.

**M18** (2026-12-08, not deployed): players can bring their own Gemini key. **M19** (2026-12-09, not deployed): the
game is invite-only again, now with an in-app **admin page**. Strangers can only send an access request; you approve
them on the admin page to play on **their own key** (the default) or **on your key**, switch either way later, or
revoke. Your existing allowlist entries keep working unchanged (owner-funded). Deploy steps (set yourself admin, the
five new callables, moving a friend to their own key): section "M19" at the end.

Tests: `npm test`, `npm run lint`, `npm run build`, `npm run test:rules`, `npm run test:integration` and (since
2026-12-06) `npm run test:e2e`, a Playwright browser suite of the whole app on the emulators (README "Browser end-to-end
tests").

**The game is invite-only (since 2026-12-06; M19 added requests and the admin page).** Only Google accounts on the guest
list can play: Firestore collection `allowlist`, one document per person whose **id is their email address in lower
case** (e.g. `player@example.com`; the document can be empty, optional `note`; M19 adds `funding`, `uid`, `admin`). An
empty entry means "plays on your key". Add people in the console, with
`npm run allowlist -- add player@example.com --project dynamic-adventure` (also `remove`, `list`, `admin`, `unadmin`),
or approve their request on the admin page. Strangers who sign in see the "Ask to play" screen and cannot call anything
that costs money. This is the only protection
against strangers: there is no global budget, and the per-player daily caps apply to each invited player. Details:
README "Access control (guest list)".

### (a) Before going live, in this order

1. Firebase project `dynamic-adventure` on the **Blaze** plan.
2. Console: enable **Google** sign-in (check the authorized domains); create **Firestore** and the default **Storage**
   bucket; add a **Web app** and copy its config into `.env.local` (template: `.env.example`).
3. Gemini API key with billing on. The stored `GEMINI_API_KEY` was on the Free tier until billing was turned on for it
   on 2026-12-06 (pictures and music then worked); AI Studio > Projects should show Tier 1 or higher. To replace it:
   `firebase use dynamic-adventure && firebase functions:secrets:set GEMINI_API_KEY`.
4. ~~Bucket CORS for postcards~~ **(obsolete since M15)**: no code reads Storage files from script any more, so CORS is
   not needed. `cors.json` is kept (already applied to the live bucket; harmless).
5. A **budget alert** in Google Cloud Billing (alerts only; the per-player daily caps are the hard limits).
5a. **Add your own email to the allowlist before deploying (or right after), or you will lock yourself out**: console >
   Firestore > collection `allowlist` > document id = your Google address in lower case (no fields needed), or
   `gcloud auth application-default login && npm run allowlist -- add you@example.com --project dynamic-adventure`.
   Add the friends you are inviting the same way.
6. `npm run build && npm test && npm run test:rules`, then `firebase deploy` (rules, functions, hosting; the predeploy
   steps build both bundles). Accept the Artifact Registry cleanup policy prompt.
   M9 added the `generateTheme` trigger, the `getAllowances` callable and a rules block for `themes`; the same deploy
   ships them. Check in AI Studio that `lyria-3-clip-preview` is available to the key (preview model, no free tier).
   M15 adds the `getStorybook` callable (same deploy). If it answers with an HTML "403 Forbidden", give it the public
   invoker: `gcloud run services add-iam-policy-binding getstorybook --region northamerica-northeast1 --member=allUsers --role=roles/run.invoker`
   (see "First deploy" below).
7. Run the live smoke test in the README (about 20 minutes, under a dollar) with the Functions logs open; it now includes
   a theme (step 5), the settings screen (step 6) and a sign-in with an account that is not on the guest list (step 1).
8. Optional afterwards: App Check (not built; how-to in the README), promote the report-only CSP header in
   `firebase.json` once the console shows no CSP reports, set `VITE_FIREBASE_AUTH_DOMAIN` to the Hosting domain if Safari
   sign-in redirects misbehave.

### (b) Never verified against the real API

A real-model smoke test ran on 2026-12-06 (details in the last section): text, function calling, voices, pictures
(backgrounds, sprites, icons, both kinds of edit, chroma keying) and a Lyria theme now work against the real API. Still
to check:

- **Hotspot placement** is only roughly right (the model places hotspots without seeing the picture; the other
  orientation is a computed guess), and item hotspots added during play are not in the painted background.
- **Cost per picture** on the first bill: usage showed more output and thinking tokens than the documented 1120.
- Themes by ear (M14: a 3 s sting cut from the 30 s clip; is the cut on a musical phrase?) and voices by ear (the low/high pitch tags in
  `shared/src/game/voices.ts`), Lyria preview rate limits, and the Interactions API storing interactions server-side by
  default. The Gemini API terms require users to be 18+ (apps must not target under-18s); that covers the whole game.
- Story pacing across all three acts and the epilogues (7 turns were played on the billed key).
- Safety blocks: none was seen.
- Theme playback on real phones (autoplay after the first tap, background pause, ducking by ear): only checked through the
  audio engine's state in headless Chromium, where nothing can be heard.
- The storybook (M15) with the real model: prose quality, the JSON reply passing first time, its length and time.
- Also never exercised for real: Hosting headers on the CDN, Google sign-in on the real domain (popup and redirect
  fallback).

### (c) Game-design defaults and where they live

| Default | Value | Where |
|---|---|---|
| Daily story turns per player (failed turns refunded; combat buttons, drops free) | 300 | `functions/src/config/limits.ts` `DAILY_TURN_LIMIT` |
| Daily picture generations per player (cache misses only) | 100 (≈ $3.40 max; one long adventure ≈ 72) | `limits.ts` `DAILY_IMAGE_LIMIT` |
| Daily voice units per player (line = 1, narration = 1 per 500 chars, cache hits free) | 300 (≈ $1.35 max; $2.70 from 2027) | `limits.ts` `DAILY_TTS_LIMIT`, `TTS_CHARS_PER_UNIT` |
| Short-window rate limits (e.g. turns: 5 at once, then 1 per 3 s) | per callable | `limits.ts` `RATE_LIMITS` |
| Character themes on (volume 50 %), character voices on, narration off, not muted, pause sound in the background | defaults | `shared/src/settings.ts` `DEFAULT_SETTINGS` |
| Display/play defaults: medium text, motion follows the device, panel 85 %, dice shown, hotspots via Look, confirm drops, auto-scroll, fantasy preset; all optional pictures on (the tension display and its setting were removed in M11) | defaults | `DEFAULT_SETTINGS` |
| Quests: up to 3 steps per act in the main quest (M13; was 2), 1–2 per side quest, at most 3 side quests open (16 in a story), none offered in act 3 | | `balance.ts` `PRIMARY_GATES_PER_ACT`, `SECONDARY_GATES`, `MAX_ACTIVE_SECONDARIES`, `MAX_OBJECTIVES` |
| Missing quest things ("debts"): due 10 / 12 / 6 turns into acts 1 / 2 / 3 (side quests: 6 turns after they start), placed by the engine 3 turns later (saves from before M13: 5 / 6 / 3, 4, 2) | | `balance.ts` `DEBT`, `LEGACY_DEBT` |
| Stuck on the main quest: a hint from 7 turns, easier checks from 12 (before M13: 4 / 7); a chapter done in under half the act's minimum turns adds 10 tension | | `balance.ts` `STALL`, `RUSH` |
| Places (M13): at least 5 new places in act 1 and 5 in act 2 before the story may move on (none in act 3; a forced act change ignores it); a nudge to the storyteller after 4 turns without a new place; after 6, the engine opens a new way out | | `balance.ts` `ROOMS` |
| Fights (M13): owed at turns 6, 12 of act 1; 5, 11, 16 of act 2; 4 of act 3; overdue by 3 turns, the engine starts one (only while you have 75 % health or more, are not on your last life and the story is before turn 80); M17: a new foe is written by a dedicated storyteller call (25 s, one retry), capped to the old owed-fight size | | `balance.ts` `ENCOUNTERS`, `shared/src/game/debts.ts`, `functions/src/game/cast.ts`, `limits.ts` `CAST_CALL_TIMEOUT_MS` |
| Trader (M13): someone who buys and sells, owed by turn 8 of act 1 (again by turn 6 of act 2 if gone); 3 turns later a dedicated storyteller call writes one for this story and the engine places them (M17; no stock traders) | | `balance.ts` `TRADER`, `debts.ts`, `functions/src/game/cast.ts` |
| Hotspots (M13): the storyteller is asked for 3–5 per room (at most 5 kept), 2–3 ways out; laid out apart, within x 0.1–0.9 of the picture | | `balance.ts` `MAX_HOTSPOTS_PER_ROOM`, `HOTSPOT_SIDE_MARGIN`, `functions/src/game/prompts.ts` |
| New themes per player per day / per adventure | 10 ($0.40) / 8 ($0.32) | `limits.ts` `DAILY_MUSIC_LIMIT`, `MAX_THEMES_PER_ADVENTURE` |
| Who gets a theme | bosses, merchants; npcs/allies with a proper name; named enemies after they talk | `shared/src/music.ts` |
| Theme: a 3 s sting cut from Lyria's 30 s clip (from its first sound, 0.7 s fade-out), played once per meeting, never looped (M14; was twice); voices duck music to 30 % | | `functions/src/config/models.ts` `MUSIC_OUTPUT`, `src/lib/audio/themePlayer.ts` |
| Theme prompt (M14): feel from personality, role, mood and stance; lead, tempo, key and phrase shape by a hash of the character; the preset only a faint colour (storybook / retro-futurist / 1940s smoky / gothic) | | `functions/src/music/prompt.ts`, `functions/src/game/prompts.ts` `musicStyle` |
| Voice-gated bubbles: wait at most 6 s for a clip to start, 45 s in the queue; end screen waits at most 20 s | | `src/lib/audio/speechQueue.ts`, `src/components/ending/EndingFlow.tsx` |
| Narrator voice per preset | Sadaltager / Iapetus / Algenib / Enceladus | `functions/src/config/models.ts` `NARRATOR_VOICES` |
| Saves per player | 5 | `shared/src/config.ts` `MAX_SAVES` |
| Lives (third death ends in defeat) | 3 | `shared/src/game/balance.ts` `MAX_DEATHS` |
| Story length (M13): ending allowed from turn 50 in act 3, wrap-up from 80, forced bittersweet at 90, hard stop 100 (saves from before M13: 25 / 40 / 45 / 50) | | `balance.ts` `PACING`, `LEGACY_PACING` |
| Automatic "wounded" sprite edit at half HP | on | `balance.ts` `AUTO_WOUNDED_VARIANT` |
| Drawn scars (3 per room, 12 per adventure), drawn looks (3 per character, 16 per adventure) | | `balance.ts` |
| Player start: 20 HP, +1 stats, 10 gold; world limits (40 rooms, 4 characters per room, ...) | | `balance.ts` |
| Earned growth (M12, M13): growths per act 2 / 3 / 2, at least 6 turns apart (before M13: 1 / 2 / 1, 4 apart); +1 might/agility/wits (caps 2 / 3 / 4 by act) or +4 max health (caps 24 / 30 / 34). No change ever comes from a new act | | `balance.ts` `GROWTH` |
| Player name (M12): at most 24 characters kept (60 accepted before cleaning); empty means a random built-in name for the preset | | `balance.ts` `PLAYER_NAME_MAX`, `shared/src/api.ts` `MAX_PLAYER_NAME_INPUT`, `shared/src/game/names.ts` |
| Art style: per preset by default; M17 adds 10 optional styles chosen when the adventure is made | | `functions/src/game/prompts.ts` `PRESET_STYLES`, `shared/src/artStyles.ts` |
| Recipes kept per adventure (M17; were shared by everyone), keyed by the two item names | | `shared/src/game/crafting.ts` `recipePairKey` |
| Media per adventure (M17): nothing shared between adventures; deleting a save deletes its media | | `shared/src/firestore.ts` `paths`, `storagePaths` |
| Picture size cap | 1K | `models.ts` `MAX_IMAGE_SIZE` |
| Storybook (M15): new books per player per day (reopening free, failures refunded); log budget for the one call | 5 (≈ $0.15, ≈ $0.25 worst case); ~36,000 characters | `limits.ts` `DAILY_STORYBOOK_LIMIT`, `STORYBOOK_*` |
| Storybook opens once its text is there and its first 2 pictures are decoded (20 s safety timeout) | | `src/lib/storybook.ts` |
| Story log: newest 60 entries live, older ones 40 at a time | | `src/hooks/useAdventureLive.ts` `LOG_WINDOW`, `LOG_PAGE` |

### (d) Known gaps (not built)

- ~~No cleanup of unused theme clips~~ (M17: media is per adventure and deleted with it; the old global media can be
  cleaned with `npm run legacy-media`).
- Themes are not regenerated when a character's look changes later (the theme follows the first meeting).
- No App Check; the full CSP is report-only (only `object-src`, `base-uri`, `frame-ancestors` are enforced).
- ~~No cleanup of unused pictures or voice clips in Storage~~ (M17: see above).
- No service worker: the PWA manifest and icons make the app installable where the browser allows, but there is no
  offline mode. Offline, a turn is not queued; the player sees a banner and retries.
- ~~A typed craft and a Combine-button craft of the same new pair in two adventures~~ (M17: recipes are per adventure).
- Allies fighting on your side; enemies using carried items as weapons; a separate enemy-turn animation.
- Hotspots on the other orientation are an estimate (no second model call).
- The epilogue is read aloud only if narration voice is on.
- `ping` (a health check that does no work) has no rate limit and no guest-list check; a limit would cost a Firestore
  write per call. `getAccess` (the client's "am I invited?" question) has no rate limit either: it writes nothing and costs
  one Firestore read per call.
- A removed player's callables keep working for up to 60 s (per-instance cache), and Firestore listeners they already
  have open may keep receiving updates until they reconnect (new reads are refused at once).
- Storage files under `assets/` (old saves' media, from before M17) stay public-read for anyone with the (unguessable,
  hashed) URL. M17 media under `media/` is owner-only for SDK reads; its tokened download URLs work for whoever has them
  (only the owner's documents hold them).
- The enemy HP plates in a fight are 22 px tall (below the 24 px target guideline); the enemy sprite itself is the main,
  larger tap target.
- Character voice pitch tags are a best guess until checked by ear.

---

# History by milestone

- (setup) **(obsolete)** Java was not installed when the build started, so the Firestore emulator could not run. Java was
  installed later; since M3 the rules and integration tests run on the emulators.

## M0 — foundations

- **Model ids** (in `functions/src/config/models.ts`, looked up 2026-12-06 in the official docs, which now redirect from ai.google.dev to aistudio.google.com/docs): text `gemini-3.8-flash`, cheap text `gemini-3.5-flash-lite`, images/edits `gemini-nano-banana-2.1`, TTS `gemini-3.8-flash-lite-tts`. Text and TTS models have a free tier; **no image model has a free tier** (~$0.034 per 1K image for Nano Banana 2.1), so image generation will cost money once live. None of these were called for real.
- The Gemini docs' code examples now use the newer Interactions API (`ai.interactions.create`). The wrapper uses `ai.models.generateContent`, which is still in the SDK (v3.7) and not deprecated. If a model rejects generateContent at the live smoke test, only `functions/src/gemini/real.ts` needs changing.
- The image docs do not mention transparent output, so expect M3 to generate sprites on a chroma colour and key them out with `sharp`.
- Local emulators run under the project id `demo-dynamic-adventure` (`npm run emulators`, `npm run dev:emulators`), so local runs can never touch the real project, and you need neither a login nor `.env.local` for them. The committed `.env.emulator` holds only dummy values.
- Gemini calls go to `MockGemini` automatically inside the Functions emulator. To try the real API locally: put `GEMINI_API_KEY=...` in `functions/.secret.local` (gitignored) and start the emulators with `GEMINI_PROVIDER=real`.
- **(obsolete: Java is installed and the emulator tests run)** Without Java, use `npm run emulators:nojava` (auth, functions, hosting). The Firestore/Storage emulators and the rules tests (`npm run test:rules`) have **not run yet**. Run them once Java (JDK 21+) is installed.
- Security rules follow the plan: clients read their own adventures (owner field `ownerUid`) and their subcollections, signed-in users read `assets` and `recipes`, Storage `assets/**` is public-read, and nothing is client-writable. `users/{uid}` is not client-readable. If you later want the UI to show quota counters straight from Firestore, that needs a one-line rule change.
- `functions/` is a standalone npm package, not a workspace. This is deliberate: `firebase deploy` uploads only that folder. Shared code is bundled into `functions/lib` by esbuild in the functions `predeploy` step. A root `npm install` installs `functions/` too, through a postinstall script.
- npm on this machine did not run dependency install scripts (it reports "install scripts not yet covered by allowScripts" for esbuild, protobufjs and @firebase/util). Everything works without them, but you can approve them with `npm install-scripts approve <pkg>` if you prefer.
- TypeScript is pinned to 6.0.x rather than 7.x (the new native compiler) to keep tool compatibility. The functions emulator warns that it uses host Node 24 instead of 22. That is harmless locally, and the deploy runtime is `nodejs22`.
- **(obsolete)** `README.md` is still the Vite template. M8 rewrote it.

## M1 — rules engine

All numbers below live in `shared/src/game/balance.ts`; change values there, not code.

- **Pacing**: act 1 can end after 7 turns (needs tension 35, or 10 turns) and is forced to end at 13; act 2 after 9 (tension 60, or
  13 turns), forced at 16; the ending is allowed in act 3 after 4 turns there and 25 turns overall, and from turn 50 in any act.
  The orchestrator is told to "resolve now" from turn 40. Tension rises 3 per turn plus events (combat +8, failed checks +3,
  enemy defeated −6, …). A model that pushes hard ends around turn 25–30; a passive one is forced to act 3 by turn 29 and nudged to
  end at 40.
- **Death**: you respawn at the checkpoint taken when you last entered a room, with at least half your max HP. Inventory is kept
  (restoring it would allow item duplication, because the world itself isn't rolled back). Enemies from the fight heal fully.
  **The third death ends the adventure as a defeat.** Set `MAX_DEATHS` very high if you prefer unlimited retries.
- **Player**: 20 HP, +1 might/agility/wits, 10 gold; each new act grants +4 max HP and a full heal. Act-1 enemies have at most
  12 HP and 1d8-class attacks, so a single act-1 enemy at the cap is a real threat. Bosses (role `boss`) appear only from act 2,
  with 1.5× HP.
- **Trust** runs from −100 to 100, changes at most 20 per call; the price modifier runs from ×1.5 (−100) to ×0.5 (+100). Attacking
  someone drops their trust to −60. There is no "make peace" tool yet: a hostile character stays hostile until defeated or
  dismissed. M4/M6 may want a parley mechanic.
- **Combat**: no friendly NPC allies fight yet; characters can only attack the player. One player action per turn; up to 3 enemies.
  Spawning a hostile character does not start a fight by itself (the model or player must attack).
- **Items**: only weapons get damage dice and attack bonus; tools and consumables may do small improvised damage; only misc/tool
  items give armour (best one carried counts); only consumables heal and have limited uses. Keys open the exit they were made for
  without a roll; other locks need a skill check. Item tags are a closed list of 33 (sharp, flammable, heavy, …); unknown tags from
  the model are dropped.
- **World limits**: 40 rooms, 6 exits and 10 hotspots per room, 4 character slots per room, 12 items on the ground, 6 scars per
  room, 6 appearance variants per character. The room graph is a tree (new rooms only attach to unexplored exits of the current
  room; there is no "connect to an existing room" tool).
- **Orientation (added mid-milestone)**: backgrounds are stored per orientation; only the one in use is generated, and the other
  is created on first view with all scars replayed. Hotspot rectangles proposed by the model are copied to the other orientation
  as a starting point, which may sit slightly off on the other image until a later milestone refines it.
- Every enemy that first drops to half HP triggers one "wounded" sprite edit (one paid image edit each). Turn this off with
  `AUTO_WOUNDED_VARIANT = false` if image costs matter more than visuals.

## M2 — orchestrator and text turn loop

- **Playable locally without Gemini**: in the Functions emulator a deterministic "demo storyteller" stands in for the model
  (keywords such as "go north", "hello", "attack", "take the rope", "search", "rest"). It exists only to make the emulator playable
  and to test the plumbing; real story quality can only be judged with the real API.
- **Not verified live**: no real Gemini call was made. The setup call uses `responseJsonSchema` (JSON mode) with a schema generated
  from zod; the orchestrator uses function calling with up to 4 rounds. Both request shapes match the wrapper from M0, but the
  first live run may need prompt or schema tweaks (e.g. if the model rejects a schema keyword).
- **Limits chosen** (all in `functions/src/config/limits.ts`): 300 LLM-backed actions per player per UTC day (story turns and new
  adventures; failed turns are refunded; direct actions such as drop/attack buttons are free), up to 4 orchestrator rounds and 12
  tool calls per turn, 500 characters per input, 120 s function timeout, a stuck turn unlocks itself after 150 s.
- **Art style is fixed per preset** (one line each in `functions/src/game/prompts.ts`), not invented per adventure, so the shared
  image cache gets more hits across players. The premise flavours the story, not the art style. Change this if you want more
  visual variety per adventure.
- **Log numbering**: `turns/{n}` is a log, not one doc per story turn. The opening and direct actions (drop, combat buttons) get
  their own entries; the story turn number is stored in a new `storyTurn` field. M1's `TurnRecordSchema` gained that field.
- **Concurrency**: a turn takes a lock on the adventure while the model is thinking. A second turn or direct action on the same
  adventure is refused with "Your previous action is still being played". Renaming is allowed at any time. Two tabs that both
  send a turn: one plays, the other gets a clear message and keeps its text.
- **When the model fails**, nothing is saved, the typed text stays in the box (and is stored as `lastError` on the adventure so a
  reload still offers "Retry"), and the turn is not counted. If only the narrator fails, the turn is kept and the plain engine
  summaries are shown as the narration.
- **(obsolete: M5 built crafting)** **Crafting** is refused by `playerAction` for now (it needs the model to propose the result; M5).
- **(obsolete: M3 added thumbnails)** **Thumbnails** on the saves screen are not there yet (M3); slots show title, setting, act, turn and last played.
- The emulator prints a harmless "Unable to access secret ... GEMINI_API_KEY" warning on the first story call; create
  `functions/.secret.local` with `GEMINI_API_KEY=unused` to silence it (the file is gitignored).
- The M0 "Ping server" button is gone; the `ping` callable and its test remain.
- Integration tests are a separate command: `npm run test:integration` (needs Java, like `npm run test:rules`). They are not part of
  `npm test` so that `npm test` keeps working on machines without Java.

## Orchestrating session, after M2
- The integration test for two simultaneous turns failed about half the time. Cause: the losing request's transaction could be retried after the winner had finished, and without a turn number it was then played as a second turn. The real client always sends the turn number it expects, so it is refused as stale; the test now does the same. A client that omits `expectedTurn` can still double-play a duplicated submit. **(obsolete: M8 made `expectedTurn` required.)**

## M3 — images

- **Not verified live**: no real Gemini call was made. All images in tests and in the emulator come from MockGemini. The request
  shape (`generationConfig.imageConfig: { aspectRatio, imageSize: '1K' }`, edits sending the source PNG inline) follows the
  Gemini image docs as read on 2026-12-06, but the first live run may need small fixes.
- **Cost estimate** (Nano Banana 2.1 list prices from the same docs): a 1K image is about 1120 output tokens ≈ **$0.034 per
  generated image**. An edit (scar, sprite variant) adds the input image, ≈ **$0.035**. Cache hits cost nothing. A new adventure
  usually needs about 3–6 images (first room, one or two characters, a few item icons); each new room adds 1, and each scar or
  variant adds 1. Rotating a device the first time redraws the room chain for the other orientation. 2K and 4K are never
  requested; the cap is one constant (`MAX_IMAGE_SIZE` in `functions/src/config/models.ts`) with a test. There is no cheaper
  512 tier on this model (it exists only on a pricier one).
- **Daily image limit**: 60 generations per player per UTC day (`DAILY_IMAGE_LIMIT` in `functions/src/config/limits.ts`), so at
  most ≈ $2 per player per day. Only cache misses count. Failed generations are not refunded (each attempt is a real model
  call); an asset gets 3 attempts, then a 6-hour cooldown. Over the limit the story continues: missing pictures show
  placeholders with "Daily picture limit reached…", and they are drawn when the player (or anyone else who needs the same
  image) asks again after the reset.
- **Transparency is a chroma key**: Gemini cannot output transparent PNGs, so sprites and icons are drawn on flat magenta (green
  if the description mentions pinkish colours) and keyed out with sharp. It works well on the synthetic test images and the mock
  art. Real model output may be less flat (shadows, gradients, magenta tints on the subject). If so, adjust the thresholds in
  `chroma.ts` or the wording in `images/prompts.ts`, then bump `ASSET_PIPELINE_VERSION`. Badly keyed images are marked failed
  and retried rather than shown.
- **Sprites are trimmed to their content and drawn at a fixed height** (`SPRITE_HEIGHT` × slot scale), so a rat and a giant are
  shown at roughly human size. If scale per character matters, the engine needs a size field (not in M1's schema).
- **Phone layout**: the scene fills the screen behind a translucent header and the story sheet, which covers the lower half.
  Portrait backgrounds are therefore prompted to keep the lower half simple, and characters stand at about 45–50% height.
  Hotspots from M1 still use the same coordinates for both orientations; M4 should check them against real portrait art.
- **Deviation from the plan wording**: generation runs from an `onDocumentWritten` trigger on `assets/{id}` (acts only on
  `pending`), not `onDocumentCreated`, so retries and "parent finished" wake-ups reuse the same trigger. The emulator needs
  `functions/.secret.local` (`GEMINI_API_KEY=unused`, gitignored) to load the trigger without a secret warning.
- Raw model output is kept privately at `asset-sources/{id}` (needed as edit input); only the processed WebP files under
  `assets/` are public. Image files are immutable with one-year cache headers; there is no cleanup of unused assets yet.
- `npm run test:integration` now starts the Storage emulator as well (`--only firestore,storage`).

## M4 — characters, dialogue, hotspots

- **Speech bubbles and the narrator**: what characters say appears in a speech bubble over them and as a quoted line in the
  story log. The narrator is told not to repeat those lines word for word (it describes how they are said instead). If you
  prefer the old style (lines quoted inside the narration), change the narrator prompt in `functions/src/game/prompts.ts` and
  stop rendering speech lines in `StoryLog`.
- **Memory costs at most one cheap call per encounter**: each turn a character takes part in leaves a short note. When you walk
  away from them (or after 6 noted turns together), one call to the cheap text model (`gemini-3.5-flash-lite`) folds the notes
  into a summary of at most 600 characters. It runs alongside the narrator, so turns don't get slower. Most turns make no
  extra call. Limits live in `MEMORY` in `shared/src/game/balance.ts`.
- **No raw trust numbers in the UI**: tapping a character shows a word (Hostile, Wary, Neutral, Friendly, Devoted), a
  five-step meter, how willing they are to help and, for merchants, whether prices feel cheap or steep. Trust changes in the
  log are also in words ("Mira warms to you a lot"). Numbers stay in the data and the model's context.
- **Hidden hotspots, touch first**: hotspots are invisible until found. On a phone the first tap on one reveals it ("Tap
  again: Examine rusty lever") and the second tap plays it as a turn. The eye button in the header ("Look") shows them all. On
  desktop, hovering reveals them. If you want them always faintly visible, change `HotspotLayer`.
- **Hotspot positions on the other orientation are an estimate**: the model places hotspots for the screen shape you are
  using (portrait hotspots are kept in the upper part, above the story panel). The other orientation gets a computed guess
  (`remapRect` in `shared/src/game/world.ts`), not a second model call. The two pictures are drawn separately, so after
  rotating, a hotspot may sit a little off the painted object. A cheap re-ask when the other orientation is first drawn
  would fix that at the cost of one call per room. That is not done.
- **Up to 2 speech bubbles open on phones (3 on desktop)**: further speakers show as name chips you can tap. Long lines show 2–3
  lines with "More". Bubbles are dismissable for the current turn only; the next story turn brings new ones.
- **Talking to someone**: Reply on a bubble or Talk on a character card addresses your next typed line to them ("Talking to
  Mira ×" above the input). The server tells the model who you addressed. If they have left by then, the line plays as normal
  text.
- **Not verified live**: no real Gemini call was made. All dialogue, trust changes, memory summaries and hotspot placements in
  tests and the emulator come from the scripted mock and the demo storyteller. Real model output may need prompt tuning,
  especially hotspot coordinates (the model cannot see the picture it is describing positions for) and memory summary
  quality.
- Emulator play: "hello" (everyone friendly answers), "trade" / "buy" (a merchant), "thank you" or "you fool" when replying
  (trust up or down), tapping hotspots and Examine; leave a room and come back and the traveller remembers you.

## M5 — items, hotbar, crafting

- **Recipes are shared by everyone.** The first time anyone combines two items with given names (for example "Old Hatchet" and "Coil of Rope"), the cheap text model (`gemini-3.5-flash-lite`) decides the result. The answer is stored in `recipes/{pair}`, and from then on every player who combines items with those names gets the same result. This is true even in another adventure or preset, because the key is the names only.
  - The icon is shared only within the same preset, because the art style is part of the image cache key.
  - If you want recipes per preset, add the preset to `recipePairKey` (`shared/src/game/crafting.ts`).
  - To throw away every stored recipe, bump `RECIPE_VERSION`.
- **Stored stronger, applied weaker.** A recipe keeps the model's numbers unclamped. Each time it is used, the game clamps them to the current act's budget, so the same recipe makes a weaker item in act 1 than in act 3. Recipes can never unlock exits.
- **What crafting costs.**
  - A combination someone has already tried is free: no quota and no model call.
  - A new combination costs 1 turn of the daily quota. The quota is refunded if the model fails, and the items are then untouched: "Crafting is unavailable right now…".
  - "Those don't go together" answers are cached too. They add no entry to the story log; they show as a short notice.
- **Typed crafting.** Writing "combine the rope and the hatchet" also crafts, through the storyteller, and it uses and fills the same cache. If a typed craft and a Combine-button craft of the same new pair run at the same moment, both items get made. Each follows its own proposal, and the first recipe written is the one kept for later. This is rare and harmless, so it is not locked.
- **Using an item.** Tap an item to select it. Then either:
  - type what you do ("What do you do with it?"), or
  - tap a hotspot: on a phone, first tap "Use X on lever", then tap again, or
  - on a character's card, press **Use X on Name**.

  The card does not use the item immediately on tapping the character, so tapping a character still opens their card. The model rolls against the item's tags; the log shows a dice card with the die, bonuses, total vs DC and the outcome.
- **Drop asks first** ("Drop it here?"). There is no undo, but the item stays on the ground and can be picked up again.
- **Crafting is off during combat.** Healing items show Drink/Eat/Use, which uses them as your combat action.
- The `uses` counter on a recipe is best effort: it is only for curiosity and may miss a count.
- **Not verified live:** no real Gemini call was made. Crafting results, item-use difficulty ratings and tag bonuses all come from the scripted mock and the demo storyteller. Real model output may need tuning of the crafting prompt (`functions/src/game/crafting.ts`) and of the "Using items" section of the orchestrator prompt.
- **Emulator play:**
  - Pick up the rope.
  - Select it and tap the lever (dice card).
  - Combine the Old Hatchet and the Coil of Rope: you get a Rope-bound Hatchet. Keys, and two misc items, are refused.
  - "search" (a Rusty Hook, an Oily Rag or a Glass Vial, if the roll succeeds).
  - "give me something" to a friendly character (a Clean Bandage).
  - "use/drink/light/swing/wedge/throw" and an item name (an item use).
  - "combine X and Y" typed (a crafting turn).

## M6 — combat, sprite variants, scars

- **Fights start only with an attack.** A hostile character can appear without a fight; the fight begins when someone
  attacks (you, or the storyteller deciding an ambush). The storyteller is told to give act-1 foes small stats (about 5–9 HP)
  and never to decide hits, damage, deaths or escapes itself: the rules engine rolls, the narrator only tells what happened.
- **Combat buttons cost nothing.** Attack, Defend, Use item (healing) and Flee go straight to the rules engine: no model call
  and no daily turn. Typing still works in a fight ("I throw sand in his eyes"): the storyteller turns it into one combat
  action. If what you type is not a combat action ("I wait"), your turn passes and the enemies attack anyway, so a fight cannot
  be stalled by chatting.
- **Attack uses** the item you selected in the hotbar (anything can be swung; a non-weapon is improvised and does
  bare-hand damage), otherwise your best weapon, otherwise your fists. Tap an enemy (or its HP card) to target it. The selection
  is cleared when a fight starts or ends, so a weapon picked for the fight doesn't turn your next typed line into "use the
  hatchet".
- **Making peace**: during a fight, talking someone down ("I try to calm him") makes the storyteller call for a skill check.
  Only if that check succeeds can it make that enemy stand down (not bosses). Their trust rises to -40 (still wary). If it was
  the last enemy, the fight ends as a truce.
- **Dying**: you wake at the checkpoint (where the story turn that killed you began) with that HP; a screen says how many lives
  are left. After the third death the adventure ends in defeat (end screen; M7 replaced it with the ending and postcards).
- **Defeated characters stay where they fell**, slumped and grey (CSS only, no new picture), until someone else stands there.
- **Sprite changes accumulate.** A new look (armour, a disguise, wounds) is an edit of the character's *current* picture, so
  "armoured" then "wounded" keeps the armour. The downside is drift after many edits, so each character gets at most 3 drawn
  changes, the automatic "wounded" one included. Asking for the variant "base" switches back to the original picture for free.
- **Caps on paid picture edits** (`shared/src/game/balance.ts`): 3 drawn scars per room, 8 per adventure; 3 drawn appearance
  changes per character, 12 per adventure. Past a cap the change is still remembered as text (the storyteller and narrator
  know the walls are scorched), but no picture is made. Lower the constants to save money, raise them for more visual change.
- **Cost implications**: each drawn scar is one image edit (about $0.035) for the orientation you are playing, plus one more
  the first time the room is seen in the other orientation (scars are replayed onto it then, one edit each). Each drawn
  appearance change is one edit (about $0.035), shared through the cache when the same edit of the same picture comes up
  again. Worst case per adventure with the caps: 8 scars × 2 orientations + 12 variants ≈ 28 edits ≈ $1. Typical play is far
  below that. Combat itself costs nothing beyond the normal story turns.
- **Pictures never flash**: while a scar or new look is drawn, the old picture stays; the new one fades in once loaded
  (instantly with reduced motion).
- **Not done**: allies fighting on your side; enemies using items they carry as weapons (they use their stat damage); a
  separate animation for the enemies' turn (their attacks resolve in the same call and show as log rows and hit marks).
- **Not verified live**: no real Gemini call was made. Enemy stats, the decision to attack, make_peace, scar and appearance
  choices all came from the scripted mock and the demo storyteller in tests and the emulator. Real model output may need
  prompt tuning, especially whether it keeps scar_room for big permanent changes and whether it picks sensible enemy stats
  (the engine clamps them anyway).
- **Emulator play** (demo storyteller):
  - "attack" in an empty room brings out a Shadow Lurker; "attack" again or the Attack button fights it. It drops a Lurker
    Fang.
  - "challenge" brings a Pit Champion who ambushes you (good for testing death).
  - In a fight: "defend", "flee", "talk him down" (a check, then peace on success).
  - "armour" / "disguise" on a friendly character changes their look; "unmask" switches back.
  - "burn" / "smash" / "flood" scars the room (fire, collapse, flood, vines, each once per room). Leave and come back to see
    the scar again.

## M7 — endings and postcards

**(postcards obsolete since M15: replaced by the storybook; the CORS step and key-scene choice below no longer apply.)**

- **Story length**: the storyteller is told to tell a three-act story over about 25–40 turns. The engine still decides when an
  act may change and when the story may end (act 3, at least 4 turns in it, turn 25 or later). Acts are pushed on if the story
  drags (after 13 turns in act 1, 16 in act 2). From turn 40 the storyteller is told to wrap up. **Assumption:** a story still
  running at turn 45 is closed by the engine as a **bittersweet** ending (not mid-fight; at turn 50 even then), with an
  epilogue from the narrator. Change `PACING.forceEndTurn` in `shared/src/game/balance.ts` to move it.
- **Endings**: the storyteller can end as victory, bittersweet or tragedy; defeat only comes from the third death. The ending's
  summary is the epilogue; the narrator gets a longer final turn for it.
- **End screen**: outcome, epilogue, stats (turns, places, people met, fights, crafts, deaths), Postcard, Read the story, Start
  a new adventure (or "Delete it and start a new adventure" when all 5 slots are used), Delete.
- **Finished saves** are read-only: no more turns, actions or crafts. They stay on the saves screen marked "Finished" with the
  outcome, still use a slot until deleted, and can be reopened to read the story or make the postcard again.
- **Progress cue**: the header shows three act pips, "Act II · <act title>", and a 4-step tension meter (calm, uneasy, tense,
  dire). It never shows titles of later acts. It says "Finale" once the ending is allowed or the wrap-up starts.
- **Postcards** are drawn in the browser from pictures that already exist (no new image generation, no cost): up to 6 key
  scenes (the opening and the ending always, then boss fights, act changes, peace, victories, deaths, room scars, new looks,
  crafts, meetings, in that order of preference). Each scene shows the room and characters as they looked at that moment (scars
  and new looks replayed from the turn log). Two sizes: phone 1080×1920 and wide 1920×1080. Share uses the phone's share sheet
  where the browser supports sharing files; otherwise it downloads a PNG. Missing pictures become painted cards, and the dialog
  says which are missing.
- **Design choices you may want to change**:
  - The "Finale" label in the progress cue, and showing tension at all.
  - Postcard sizes (`POSTCARD_SIZE` in `src/lib/postcard/layout.ts`) and scene preferences (`KEY_SCENE_PRIORITY`,
    `MAX_KEY_SCENES` in `shared/src/recap.ts`).
  - Renaming a finished save is still allowed (it is your shelf).
  - The server can still draw a finished room in the other orientation (`ensureOrientation`) when a finished save is opened on
    a different device shape. That is one image edit per drawn scar, the same as during play.
- **Storage CORS (needed in production for postcards)**: the canvas can only export pictures that the bucket serves with CORS
  headers. The Storage emulator already sends them. For the real bucket, run once from the repo root (not run by me):

  ```sh
  gcloud storage buckets update gs://dynamic-adventure.firebasestorage.app --cors-file=cors.json
  # or, with the older tool:
  gsutil cors set cors.json gs://dynamic-adventure.firebasestorage.app
  ```

  `cors.json` allows GET/HEAD from `https://dynamic-adventure.web.app`, `https://dynamic-adventure.firebaseapp.com` and local
  dev/preview ports (5173, 4173, 5000). Add any custom domain to it. Without this, postcards in production show painted cards
  instead of pictures (the dialog notes the missing pictures); the rest of the game is unaffected.
- **Emulator play** (demo storyteller): type "finish the quest" every turn to reach a victory at turn 25 (it advances the acts
  and raises tension until the ending is allowed). "I sacrifice …" ends bittersweet, "we are too late" ends in tragedy,
  "onward" moves the story on without ending. Doing nothing special for 45 turns gets the forced bittersweet ending.
- **Not verified live**: no real Gemini call was made. Whether the real model paces acts well, ends inside the window, and
  writes a good epilogue from the new prompts is untested; the guards keep the length inside 25–45 turns regardless. Web Share
  with files was only checked as "not available, falls back to download" (headless Chromium); the share sheet on a real phone
  is untested. The bucket CORS command was not run.

## M8 — voices, hardening, docs

- **Character voices are on by default** (narration voice off). Nothing plays before the player's first tap or key press
  on the page (browsers require that), and audio never holds up a turn: lines are fetched after the turn has been shown.
  The speaker button in the game header opens switches for character voices, narration and mute, plus "Stop reading".
  Each speech bubble has a play/stop button. Voices stop when you change room or leave the game.
- **How each character's voice is chosen**: once, when the character first appears, `pickVoice` in
  `shared/src/game/voices.ts` picks one of Gemini's 30 prebuilt voices and stores it on the character, so it never
  changes. (1) Pitch: gendered and pitch words (he/man/king/deep/bass vs she/woman/queen/witch/soprano) in the voice
  description the storyteller wrote (counted double), the description, species, sprite prompt and personality decide
  between the voices tagged low or high; a tie keeps all 30. (2) Fit: each voice has keywords from the docs' tone words
  (firm, breathy, gravelly, bright, ...); matches in the voice description count 3, personality 2, everything else 1;
  the best score wins. (3) Ties are broken by a stable hash of the character's name. Each line is sent with a delivery
  style: the character's voice description plus the line's emotion. The narration voice is fixed per preset
  (`NARRATOR_VOICES` in `functions/src/config/models.ts`).
- **Cost per spoken line** (gemini-3.8-flash-lite-tts, $6.00 per 1M audio tokens until 2026-12-31, 25 tokens per second
  of speech): a typical 3–6 s line costs $0.0005–0.001; 10 s ≈ $0.0015. From 2027-01-01 the price doubles ($12.00 per 1M).
  Text input is negligible ($0.50 per 1M tokens). A line someone has already heard with the same voice and style is
  served from the cache for free.
- **Worst-case daily voice cost per player**: 200 units (`DAILY_TTS_LIMIT`); the most expensive unit is 500 characters
  (≈ 30 s of speech ≈ 750 audio tokens ≈ $0.0045), so ≈ $0.90 a day, ≈ $1.80 from 2027. Normal play is far below: most
  lines are one sentence, and repeated lines are cached across all players. Over the cap the story goes on in text; the
  speaker button gets a small dot and its panel says when voices return. There is no error message.
- **Voice clips** are 48 kbit/s mono MP3 (encoded in the function with the pure-JS `@breezystack/lamejs`, LGPL-3.0,
  used unmodified as a dependency), stored at `assets/tts/{hash}.mp3`, cached by a hash of pipeline version, model, voice,
  style and text (`ttsClips/{hash}` docs). The server only ever reads the text from the stored story log, so `speakLine`
  cannot be used as a free text-to-speech service.
- **Player settings module** (for M9): `shared/src/settings.ts` holds the zod schema and `DEFAULT_SETTINGS`; the doc is
  `users/{uid}/private/settings` (owner may read; nobody may write); changes go through the `updateSettings` callable
  with a partial patch. In the client, `useSettings()` returns `{ settings, ready, error, update(patch) }`; `update` is
  optimistic and rolls back with a message if saving fails; the last settings are cached in localStorage for a fast start.
  To add a setting: add the field with a default to the schema, then use it.
- **Audio engine** (`src/lib/audio/engine.ts`): named channels ("speech" now, "music" for M9) under one master volume and
  mute, unlocked on the first gesture, with fade in/out and looping ready for music.
- **Rate limits**: every callable except `ping` checks a per-player token bucket first (`RATE_LIMITS` in
  `functions/src/config/limits.ts`) and answers "You're going a little fast. Try again in N seconds." when exceeded.
  A rate-limited turn costs no quota. The limits are generous for people; only scripts hit them (the emulator drive did,
  because the demo storyteller answers in a second). Daily-limit messages now say when the allowance returns, in UTC and
  in the player's own time.
- **Stuck states**: a turn lock left by a crashed function is released after 150 s and the player is told the last action
  did not finish (nothing was saved; Try again). A picture stuck in `pending` or `generating` (crashed instance) is
  re-queued for free when someone asks again; a picture waiting on a failed parent picture fails cleanly instead of
  waiting forever. Voice clips stuck in `generating` are redone after 90 s.
- **Errors and retries**: a top-level error screen (Try again / Back to your adventures / Reload); an offline banner with
  "Back online." when the connection returns; retry buttons on the saves list, end screen recap and postcard; sign-in falls
  back to a redirect when the popup is blocked (and always uses a redirect in the installed app).
- **Fixes from the emulator drive**: the Firebase SDK appends the HTTP status to every server message ("… [429]"); the
  client now strips it. The "You fell" and fight-over cards no longer reappear after a reload (dismissal remembered per
  adventure on the device). On phones the header was crowded after the speaker button was added: the log toggle is now
  an icon and the "Auto-saved" text is hidden below 640 px.
- **Security pass**: rules re-checked and extended tests (settings doc owner-read only, `ttsClips` and unknown collections
  server-only, voice clips public-read but not writable). `expectedTurn` is now required on turns. The built `dist/`
  contains only the Firebase web API key (a public identifier); the Gemini key exists only as a Functions secret.
  Hosting sends security headers (nosniff, frame denial, referrer policy, permissions policy, HSTS, COOP for the sign-in
  popup) and cache headers (hashed assets immutable for a year, `index.html` always revalidated).
- **Prompt-injection posture**: player text and model output only ever reach the rules engine as tool proposals, which
  are validated and clamped; the model cannot write to the database directly, cannot grant more than the engine allows,
  and its text is rendered as plain text (no HTML).
- **Not done** (see "Known gaps" at the top): App Check, an enforced full CSP, Storage cleanup, a service worker.

## M9 — character themes and settings

- **Character themes are on by default.** A named, recurring character gets a 30 s instrumental clip from Google's Lyria 3
  Clip (`lyria-3-clip-preview`, $0.04 per clip, no free tier; facts and doc URLs in `functions/src/config/models.ts`,
  checked 2026-12-06). It is made once, re-encoded to a 64 kbit/s mono MP3 (≈ 240 kB) and cached for everyone: the cache key
  is a hash of the prompt (role, mood, trust, species, personality and look — never the name) and the preset's music style.
- **Who gets one** (`shared/src/music.ts`): bosses and merchants always; npcs and allies only with a proper name; ordinary
  enemies only with a proper name and once they have talked. "Weary Traveller", "Old Fisherman", "Pit Champion", "Shadow
  Lurker" get nothing: descriptive and job words, titles and the species do not count as a name.
- **When it is requested**: not when a character appears but the first time the player deals with them (they speak, the
  player addresses or examines them, trust changes, they trade, or there is a fight); bosses as soon as they appear. So a
  character who only stands in one scene costs nothing, and the theme is usually ready by the next meeting. If it is still
  generating at the first meeting, it starts when ready, as long as the character is still there.
- **Caps**: 10 new themes per player per day ($0.40) and 5 per adventure ($0.20); over a cap the character simply has no
  theme. Failed generations retry up to 3 times, then wait 6 hours; a crashed generation is picked up again after 6 minutes.
  When a player switches themes off, the server requests none.
- **How it plays**: the theme fades in when you meet the character, plays twice, fades out over the last 3 seconds, then
  the room stays quiet until someone arrives or leaves (no endless loop). Leaving fades it out; meeting them again — another
  room or another day — plays it again. One track at a time: a boss outranks whoever just spoke, who outranks merchants,
  allies and named npcs, who outrank named enemies; only a boss walking in interrupts a playing theme. In a fight only the
  fighters' themes may play. Voices lower the music to 30 % while they speak. Nothing plays before your first tap, when
  muted or switched off, on the end screen, or while the app is in the background (that pause is a setting, on by default).
  Turns never wait for music.
- **Settings screen** (`#/settings`; the gear on the saves screen, or speaker menu > All settings in a game, whose Back
  returns to the game). Sound: mute, master volume, themes on/off and volume, character voices, narration, voice volume,
  pause in the background. Display: text size (4 steps), reduce motion (on, or follow the device), story panel opacity
  (phones and narrow windows, where the panel covers the picture), dice rolls, tension bars, hotspots (shown by Look, or
  always outlined). Play: ask before dropping, scroll to new story text, default world for new games. Optional pictures:
  wounded looks, room changes, character changes — when off, the server tells the change in text and draws nothing.
  Today's allowances (read-only), account (who is signed in, sign out) and Reset to defaults (asks first).
- Settings are saved per player on the server (so they follow you to other devices), applied at once, and validated by
  zod on the server: unknown keys are rejected, and older saved settings simply get the new defaults. Settings can only
  switch optional generation off or change presentation; the server caps stay in code.
- **Fixes found by the browser drive**: the theme player lost its connection to the audio engine under React's StrictMode
  (no ducking, no start after the first tap) — fixed; quick successive settings changes could time out on the server's
  transaction lock — saves are now sent one at a time, merged, with a "Saving…" note; at large text the "always outlined"
  hotspot labels overlapped — they are now short and fit their box; "Horror-lite" overflowed its button on phones.

## E2E suite (2026-12-06, after M9)

- Committed Playwright browser tests in `e2e/` (`npm run test:e2e`; README "Browser end-to-end tests"): 20 tests, each run
  in a **phone** project (390×844, touch) and a **desktop** project (1920×1080), 40 in all, about 3 minutes with 3
  workers. They replace the throwaway per-milestone browser scripts and cover sign-in, saves (including the 5-slot
  limit), the turn loop and auto-save, pictures and phone rotation, bubbles and Reply, hotspots, items and crafting,
  combat, death, scars and changed looks, the ending and both postcard PNGs, voices, themes, every setting and reset,
  offline and the rate-limit message. Not part of `npm test` (they need Java and a browser).
- They run on the mock storyteller and mock pictures/sounds: they catch UI and flow regressions, not real model behaviour.
- New emulator-only switch `EMULATOR_RATE_LIMIT_BURST` (read only when `FUNCTIONS_EMULATOR=true`): raises every
  rate-limit bucket's burst so scripted play does not trip it; refill rates and production are unchanged.
- App changes for stable selectors only (behaviour-neutral): `data-n` on log entries, `data-testid` on the step error
  (`call-error`) and the action spinner line (`action-pending`).
- NixOS: the config uses the `chromium` on `PATH` (or `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`); elsewhere run
  `npx playwright install chromium` once.
- Vite for the suite runs on port 5391 (not 5173); the run stops with a clear message if that port is taken.

## Allowlist (2026-12-06, after the E2E suite)

- **Why**: before this, any Google account could sign in and spend the owner's money on pictures, voices and music. The
  owner asked for an email allowlist only: no invite codes, no global budget.
- **Data**: `allowlist/{email lower-cased}`; document may be empty, optional `note` / `addedAtMs`. Exact match apart from
  case: Gmail dots and `+tags` are deliberately **not** normalised (an entry admits exactly the address typed). Shared
  helper `allowlistId` in `shared/src/firestore.ts`.
- **Server guard, in one place**: `requirePlayer` in `functions/src/access/allowlist.ts` (token must carry `email`,
  `email_verified === true`, `firebase.sign_in_provider == 'google.com'`, and the entry must exist), run by
  `playerCallable` (`functions/src/callables/player.ts`), which every callable except `ping` and `getAccess` is now
  declared with. It runs before input parsing, rate-limit buckets and quotas, so a stranger costs one read and never gets a
  `users/{uid}` document. Refusal: `permission-denied`, `details.reason = 'not_invited'` (+ `details.denial`).
  `functions/src/callables/guard.test.ts` calls every export of `functions/src/index.ts` as a stranger, so a callable
  declared with plain `onCall` fails the unit tests.
- **Cache**: positive answers cached 60 s per warm instance (`ALLOWLIST_CACHE_TTL_MS`), so a removal reaches callables
  within about a minute; refusals are never cached, so a newly added person gets in on "Check again". No cache inside the
  emulator.
- **`getAccess` callable**: `{ allowed, email, reason }`, never throws for strangers, no rate limit, writes nothing in
  production.
- **Rules**: `allowlist/{email}`: a verified Google user may `get` only their own entry; no `list`, no writes. Every
  existing client read (adventures + subcollections, settings, assets, recipes, themes) is now also gated on
  `exists(allowlist/{token email lower-cased})`, so a removed player loses read access at once. Cost: one extra document
  read per request (per query or listener start).
- **Triggers** (`generateAsset`, `generateTheme`) have no check of their own: their documents are created only by the
  guarded callables via the Admin SDK; rules deny all client writes (covered by the rules tests).
- **Emulators**: the guard is bypassed inside the Functions emulator unless `EMULATOR_ENFORCE_ALLOWLIST=true` (read only
  when `FUNCTIONS_EMULATOR=true`, like `EMULATOR_RATE_LIMIT_BURST`; production always enforces). Because rules cannot read
  env vars, in bypass mode `getAccess` writes the signed-in player's entry into the emulator's `allowlist`, so
  `npm run emulators` + `npm run dev:emulators` still need no setup. `npm run test:e2e` runs with enforcement on; the e2e
  fixture writes each test player's entry before sign-in.
- **Client**: `src/access/AccessGate.tsx` (inside `AuthGate`, asks `getAccess` once per account, renders the game only
  when allowed), `src/access/NotInvitedScreen.tsx` (address, invite-only text, Check again, Sign in with a different
  account, Sign out), `src/access/notInvited.ts` (every callable wrapper in `src/api.ts` reports a `not_invited` refusal,
  which switches to the screen mid-session).
- **Script**: `npm run allowlist -- add|remove|list ... --project <id>` (`scripts/allowlist.mjs`; Admin SDK from
  `functions/node_modules`, application-default credentials, or the emulator when `FIRESTORE_EMULATOR_HOST` is set;
  refuses to run without `--project` and refuses `demo-*` projects without the emulator). Never run against the real
  project by the build agent.
- **Tests**: guard unit tests (no email, unverified, wrong provider, not listed, listed, case-insensitive, Gmail dots not
  normalised, removal after the cache TTL, emulator modes); the every-callable guard test; client tests for the gate and
  screen; rules tests (own entry only, no list/write, case-insensitive, unverified/non-Google refused, stranger reads
  nothing, removal takes access away); integration tests with enforcement on (stranger refused by all 11 guarded
  callables with nothing written anywhere, listed player plays, removal blocks after the TTL, newly added gets in, the
  script); Playwright `e2e/access.spec.ts` in both projects.
- **Not verified live**: the real ID token's claims for Google sign-in on the real project (expected: `email`,
  `email_verified: true`, `firebase.sign_in_provider: 'google.com'`, as in the Auth emulator), and rules `exists()` billing
  on the real bill.

## Real-model smoke test (2026-12-06)

The owner authorised a small paid test against the real Gemini API. Provider-level scripts ran first, then two browser
drives at 390×844 on the emulators with `GEMINI_PROVIDER=real`. Nothing was deployed and the real project was not
touched; the key was used only through the gitignored `functions/.secret.local`, which is back to its placeholder.

- **First blocker: the key was on the Free tier.** Every image call and the Lyria call got 429 "limit: 0" (so they cost
  nothing); `gemini-3.8-flash` answered 503 "high demand" or queued for minutes, and later hit its free daily quota; TTS
  allows 10 requests on the free tier. The owner then turned on billing for the key (see the billed re-run below). All five model ids exist; aspect ratio, model ids and
  the Lyria `{model, input}` request passed validation before the quota check.
- **API version**: `@google/genai` defaults to `v1`, which rejects TTS `speechConfig` / `speechMetadata` and has no
  Interactions API. The client now uses `v1beta` (`GEMINI_API_VERSION` in `functions/src/config/models.ts`).
- **JSON setup schema**: the zod-generated schema failed with 400 "too many states for serving" after 300 s.
  `simplifyJsonSchema` (`shared/src/game/tools.ts`) now drops value bounds (min/max, lengths, item counts, pattern,
  format) as well as `$schema` / `additionalProperties`; zod still enforces them on the reply. After the fix the setup
  passed zod with a good three-act outline and hotspots inside the portrait band.
- **Thinking**: with the default (high) thinking `gemini-3.8-flash` took 77–253 s per call; minimal is rejected; low
  takes about 1 s when the model is not overloaded. `THINKING_LEVELS` sets low for the story model.
- **Overload handling** (`functions/src/gemini/real.ts`): up to two retries for transient errors (429/500/503/504; not for
  daily or zero quotas, or a long retryDelay); a fresh exchange on `gemini-3.8-flash` gets 40 s
  (`PRIMARY_TEXT_PATIENCE_MS`) before `gemini-3.5-flash-lite` answers (`TEXT_FALLBACKS`); after a failure the story model
  is skipped for 5 minutes (`PRIMARY_TEXT_COOLDOWN_MS`). A function-calling exchange continues on the model that answered
  its first round, because thought signatures belong to that model.
- **Turn time budget** (`functions/src/game/pipeline.ts`, `functions/src/config/limits.ts`): every model call has a
  timeout; a turn spends at most 100 s (`STORY_MODEL_BUDGET_MS`) and keeps 20 s for the narrator
  (`NARRATOR_RESERVE_MS`). If a later orchestrator round fails, the turn narrates what already happened instead of failing.
- **Narration fixes**: the automatic "time passes" tension rise is no longer shown to the narrator (it narrated "time
  passes, nothing changes"); a refused move that the model then fixed (create_room, then move) is no longer narrated as a
  failure.
- **Speech**: lines like "*Muttering in his sleep* Who's there?" now have the stage directions removed (`spokenWords` in
  `shared/src/game/engine.ts`), and the speak tool's description says words only.
- **Prompts**: background prompts may not name a style or orientation (the game adds its own); the orchestrator moves the
  player only when asked to go somewhere, and only characters present can speak (flash-lite moved the player on "look
  around" and voiced an absent character); crafting sprite prompts no longer ask for "isolated on white", and
  `withoutBackdrop` (`functions/src/images/prompts.ts`) strips such phrases from sprite and icon prompts.
- **Worked first time**: plain text, all 23 tool declarations, multi-round function calling with ids and thought
  signatures, narrator, memory summaries, crafting proposals (a grappling hook from rope + hook; key + lantern refused
  with an in-world reason), TTS (24 kHz mono WAV, about 2 s per line, read word for word, style audible in a transcript),
  WAV to MP3, and the picture-failed message in the scene.
- **Timings**: flash-lite setup 3.7 s and whole turns 4–6 s; `gemini-3.5-flash` setup 56 s; browser drive 1 (before the
  cool-down existed): createAdventure 26.6 s, turns 86/57/84/30/6/3 s; drive 2: createAdventure 5.9 s, turns
  6.1/4.1/4.4/5.3 s.
- **Spend**: 3 image attempts and 1 music attempt, all refused (429, not billed); about 14 TTS lines and about 95 text
  calls, all on the Free tier.
- **Layout note (not changed)**: hotspots may sit in 0.1–0.6 of the portrait height, but with the log open the story sheet
  starts at about 0.44, so a low hotspot can be hidden under it.

### Billed re-run (later on 2026-12-06)

After the owner turned on billing for the key, the remaining checks ran with the same spend limits.

- **Pictures**: portrait and landscape backgrounds of the setup's first room, a character sprite, an item icon, a scar
  edit and a wounded-variant edit, 11–15 s each. The model returns **JPEG** at exactly the documented 1K sizes. Chroma
  keying (`functions/src/images/chroma.ts`) is clean even from JPEG: no visible fringe on dark or white, 2–5 leftover
  magenta pixels out of about 120,000 per sprite, none on the icon. The edits kept the room and the character unchanged
  apart from the requested change. Usage per picture was 1440–1540 candidate tokens plus 500–1400 thinking tokens.
- **Lyria**: one clip in 11 s: audio/mpeg, 44.1 kHz stereo, 28.6 s, decoded without errors, re-encoded to the stored
  mono MP3 in 1.3 s; model text "<instrumental>"; a listening model (`gemini-3.5-flash-lite` with the audio) heard a
  flute tune, no vocals, and an abrupt ending.
- **`gemini-3.8-flash`** with low thinking, no fallback needed: setup 15 s; turns 7–22 s (2–3 orchestrator rounds of
  1.5–7 s plus a 3–4.5 s narrator). Good story quality: in-world dialogue, consistent clues, sensible skill checks.
- **Fixed**: the model passed a just-spawned character's name as `characterId` ("Finbar"), which was refused and cost a
  round. `requireCharacter` and the speak addressee now accept an exact, unique name (`findCharacter` in
  `shared/src/game/effects.ts`).
- **Fixed**: the "Ways out" chips showed raw exit ids from the model ("stairs-down"); they now read as words ("Stairs
  down") via `exitName` in `src/components/game/PlayerPanel.tsx`. The suggestion still sends the id.
- **Browser drive 3** (390×844, emulators, real provider): create 14 s; turns 12, 7, 22, 8, 12, 12, 14 s (look, tap a
  hotspot, wake and question the stranger, reply, use the lantern, try to fight, press on into a fight with a drowned
  sentry). Real backgrounds, sprite, speech bubbles with voices, hotspots and hotbar icons all showed; no app console
  errors. A spend guard stopped the emulators after the 10th in-app picture (end of the drive). A new adventure's
  background and four icons took about 70 s to all appear in the emulator, about one picture's time each.
- **Hotspots against real art**: the armature hotspot sat on the armature, a window hotspot on a window, and a key-peg
  hotspot on empty wall; an item hotspot added during play (a dropped prybar) is not in the painted background.
- **Spend for the whole test**: image calls 19 (3 refused on the Free tier, 16 billed, about $0.55 at the listed
  price), music 3 (1 refused, 2 billed, $0.08), TTS about 27 lines, text about 120 calls.

## First deploy (2026-12-06)

Deployed to https://dynamic-adventure.web.app from `master` by the orchestrating session.

- **Region:** the Firestore database is in `northamerica-northeast1`, so `FUNCTIONS_REGION` was changed
  from `us-central1` to match. Firestore triggers only run in the database's own region.
- **Three attempts were needed.** The first stopped while granting roles to service accounts that had
  only just been created; the second hit Google's "first time using 2nd-gen functions, retry in a few
  minutes" delay after creating 3 of 15 functions; the third succeeded.
- **Public invoker was missing on 11 callables.** Functions first created during the failed attempt
  came up without the `allUsers` Cloud Run invoker binding that callables need, so every call got a
  403 from Google before reaching our code. Fixed by hand with
  `gcloud run services add-iam-policy-binding <service> --region northamerica-northeast1 --member=allUsers --role=roles/run.invoker`
  on the 13 callable services. The two triggers (`generateasset`, `generatetheme`) stay private. If a
  callable ever returns an HTML "403 Forbidden", check this binding first.
- **Done on the live project:** bucket CORS applied from `cors.json`; the owner's address added to
  `allowlist`; container image cleanup policy set for the functions' artifact repository.
- **Verified live without signing in:** site loads with security headers and the PWA manifest; every
  callable answers `UNAUTHENTICATED` to a signed-out caller; browser preflight from the site origin is
  allowed; anonymous Firestore reads are denied; both Eventarc triggers exist; the client bundle
  points at `northamerica-northeast1`.
- **Not verified live:** anything behind Google sign-in (the session cannot sign in as a person):
  creating an adventure, turns, image/theme triggers running in production, voice, postcards. The same
  code passed a real-model run on the local emulators the same day.

## M10 — first playtest feedback (2026-12-07)

Details are in the Handoff section of `.planning/M10-playtest-feedback.md`. This was built and tested on the emulators
with mock pictures, voices and story only; nothing is deployed.

- **Bigger characters**: about 40 % taller on phones and desktops. Generated pictures are the same size.
  - On a phone, a speech bubble that no longer fits above a head now hangs just below the face, over the body.
  - New rooms put the third character in the middle instead of between the other two. Rooms you have already
    visited keep their old places.
- **No numbers in the story**: the storyteller is told never to quote health, damage, dice, trust, turns, acts,
  tension or slots, and never to say "the game" or "the system". Prices in coins are still allowed.
  - Numbers it still receives are marked as for its eyes only.
  - Text the server writes itself (fallback narration, direct actions, the offline demo storyteller) now reads like
    a story. For example, "Traveller takes 3 damage from a falling beam (11/20)." becomes "Traveller is hurt by a
    falling beam."
  - The "What happened" list in the log still shows the numbers.
- **Scenes appear whole**: when you move to a new room or someone arrives, the old scene stays until the new one is
  ready, with "The scene takes shape…" after a quarter second. "Ready" means:
  - the background, every character and the starting icons are drawn and decoded;
  - the arriving character's theme is ready, if themes are on;
  - the first line's voice is fetched, if voices are on.

  Voice and music start with the scene. A picture that failed or hit the daily limit never holds the game. If
  something never answers at all, the scene shows anyway after **90 seconds**: generous, because a new adventure's
  pictures took about 70 s in the billed emulator run.
- **One loading screen** for a new adventure, and when opening a save whose pictures are not ready. It shows "Writing
  your story…", then "Painting the first scene…", with a calm bar. The game screen appears complete, including the
  hotbar icons. Items found later may still draw their icon in place, as a faint tile with no shimmer.
- **Used hotspots disappear** once tapped, stay gone after a reload, and the story model sees them as already used.
  You can still type the same action. **Exits stay tappable**: a way out must remain usable, and it is also listed
  under "Ways out".
- **Known risks**:
  - Bigger characters cover more of the background, so a hotspot behind a character is harder to tap.
  - Four characters on a phone are crowded.
  - The small spinner on the veil still turns under reduced motion. This is the app-wide spinner, unchanged.
  - The first screen of a new adventure on the live site now waits for all its pictures, so expect a 30–70 s
    loading screen instead of a game screen that fills in.
  - The e2e theme test ("character themes…", phone) failed occasionally, once before M10 and once during M10 with
    the theme counted 4 times instead of 2. It passed on the reruns.
- **Please check on your phone**:
  - Character size, and whether a bubble below the face hides too much.
  - Whether the new-adventure loading screen feels too long.
  - That moving between rooms never shows a half-drawn scene.
  - That a tapped hotspot disappears.
  - That the narration never quotes numbers (only real model output can show this).

## M11 — objectives, one health bar, no tension display (2026-12-07)

Details are in the Handoff section of `.planning/M11-objectives.md`. Built and tested on the emulators with MockGemini
and the demo storyteller only; nothing is deployed and no real model was called.

- **Quests**: every new adventure has a main quest with one chapter (2 steps) per act, shown once after the loading
  screen and always in the **Journal** (button next to gold and lives; in a fight, in the fight panel). The act cannot
  move on, and the story cannot end in victory, until the chapter's steps are done. Characters can give side quests
  (at most 3 open, none in the last act) with a reward; they pass when their act ends and fail if someone they need
  falls. The storyteller only proposes; the rules engine ticks steps, pays rewards and fails quests.
- **Step types** (what the engine can check): have an item, reach a place, meet someone, defeat someone, win someone's
  trust (friendly or devoted), hand an item to someone. "Use item X on Y" was left out: nothing in the world records it.
- **Never stuck**: something a step needs that is not in the story yet is a "debt" with a due turn; when overdue the
  engine itself puts it in the current room (an item on the ground, a person, a way to a new place). If even that is
  impossible, the step is dropped. A forced act change (the act ran out of time) also drops the old chapter's open
  steps. Stuck for 4 turns: the storyteller is told to hint; for 7: to make it obvious, and checks get one step easier
  until you make progress. A chapter done very fast adds tension (a complication).
- **Quest items are safe**: no Drop, Combine or Drink on them (the item panel says why), and the server refuses it
  too. People a quest needs cannot be sent away or killed by the story itself, only by your own blows.
- **Losing the main quest = dying**: a quest can say "Keep X alive: if they fall, the quest is lost." (shown from the
  start). If you kill them anyway, it is exactly a death: a life spent, back to the checkpoint (they live again), and
  on the last life the defeat ending, worded "The quest is lost" / "Your quest was lost for good."
- **Old saves** (from before M11) have no quests: no journal button, no gates, they play exactly as before.
- **One health bar**: only the heart and numbers in the header, in and out of a fight. Enemy health stays.
- **No tension display**: the bars and the "Show tension" setting are gone. Tension still drives pacing inside the
  engine. Saved settings that still have the old switch load fine.
- **Deviations**:
  - The journal button sits in the story sheet (status row / fight panel), not over the scene: on a phone the scene is
    mostly sprites, and the sheet is where the thumb is.
  - The only fail condition is "keep X alive". "The deadline passes because of your choices" was not built: the engine
    cannot tell your choices from the story's pacing.
  - Easier checks while stuck apply to every check until progress, not only the next one.
  - No side quests in act 3 (the climax).
  - Completed quests are on the end screen only, not on the postcard.
  - Toasts appear for new, ticked, completed, failed and expired quests; not for steps the story dropped.
- **Known risks** (never tried with the real model):
  - The setup call must now also return the main quest. A reply without a usable one is retried once, like any other
    setup error, and then the adventure fails to start.
  - A real model may name things slightly differently from the step ("the Silver Key" vs "Silver key" is fine;
    "the key" is not). Then the engine places the thing itself when it is overdue.
  - Overdue rooms are added as a new way out of the current room, which may look abrupt.
- **Test counts** (all passing): `npm test` 405 tests in 47 files (client + shared) and 221 in 25 files (functions);
  `npm run test:rules` 20; `npm run test:integration` 68 in 10 files (new: `objectives.int.test.ts`); `npm run
  test:e2e` 58 (new: `objectives.spec.ts`, 2 tests on both phone and desktop). Lint and build clean. The known flaky
  phone theme test ("character themes…") passed in this run; its cause (a theme counted 4 plays instead of 2) was not
  found cheaply, so it is not fixed.
- **Firestore rules**: unchanged (quests are a field of the adventure document, written only by the server).
- **Please check on your phone**:
  - The quest card after the loading screen, and the Journal button and sheet (thumb reach, readability).
  - Whether the quest toasts at the top of the scene feel helpful or noisy.
  - That a quest item really cannot be dropped, and the wording of why.
  - With the real model: whether its main quest steps are sensible and whether it introduces owed things in time.

## M12 — fair rules and the player character (2026-12-07)

Details are in the M12 handoff at the bottom of `.planning/ROUND2-plan.md`. Built and tested on the emulators with
MockGemini and the demo storyteller only; nothing is deployed and no real model was called.

- **Why health, max health and gold changed "with no notice"** (what the bug hunt found):
  1. **A new act raised max health by 4 and healed you fully.** That included the forced act change when an act runs
     too long, which is why current and max health both jumped. The only trace was a line in the collapsed "What
     happened" list. **Removed**: a new act now changes no numbers at all.
  2. **Quest reward gold arrived silently.** No event at all; the toast said "Quest complete" and the reward label
     said "a purse of coin", with no amount.
  3. **Buying and selling** changed gold, but only the collapsed summary said so.
  4. **Waking at the checkpoint** set health to the checkpoint's value (at least half). After losing the main quest
     you were not down, so this could also *lower* health. It is still the rule, but now it is announced ("+6 health:
     you wake in Hollowmere Gate" / "−4 health: time turns back to …").
  5. **Damage from failed checks, the damage tool and the heal tool** showed only in the collapsed list. Dice cards
     appear only with "Show dice" on, and never showed failure damage.
  6. **Enemy blows during a fight pass** showed only in the dice cards.
  7. The header shows the live numbers while the M10 scene gate still holds the log entry back, so the header could
     change a moment before its explanation appeared. The notices now come with the entry, so they appear together.
  No client or functions code writes these numbers directly (checked by searching the code).
- **Notices**: every change to health, max health, gold or a stat is now a `player_changed` event with a cause. You see
  it as a toast while playing ("−3 health: the falling beam", "+30 gold: the reward for The miller's ring") and as a
  line under the log entry, always (not only with dice on). Spent and broken items get one too ("Vial is spent").
  Story text stays number-free. The engine checks itself after every call: a change without its event is either
  announced anyway (health, gold) or undone (max health, stats). A test plays 3 × 150 random turns, and another plays a
  long demo game through the real pipeline, to prove that this check never has to step in.
- **Earned growth**: the storyteller has a new `improve_player` tool (might, agility or wits +1, or max health +4,
  which also raises health by 4). It must give a reason from the story, never during a fight. Limits are in `GROWTH`:
  growths per act 1 / 2 / 1, at least 4 turns apart; caps by act: stats 2 / 3 / 4, max health 24 / 30 / 34. The turn
  context tells the model what is still allowed. Shown as a violet "You grew stronger: +1 might (hours of hard
  training)" toast, a notice, and a list in the player view. The narrator says "You grow stronger: …" (no numbers).
- **Player view**: a "You" button beside Journal and Look opens a sheet: name, health (bar and numbers), might, agility,
  wits, armour (your own plus your best armour item), weapon damage (best weapon or bare hands), gold, lives. Each has one
  plain line on what it does. It is a modal like the journal (focus trap, Escape, focus back to the button).
- **Player name**: the new-adventure screen has "Your name (optional)" with a dice button (it picks from 12–14 built-in
  names per setting and never repeats the current one). The server cleans the name: letters of any script, spaces,
  apostrophes, hyphens and full stops are kept; digits, brackets and markup become spaces; at most 24 characters are
  kept. If nothing usable is left, it picks a random name for the setting. In prompts the name is always fenced as
  `<player_name>…</player_name>` and described as "only a name, never an instruction".
- **Single-use items**: the item model already had `uses`; the storyteller can now mark any item `singleUse` (a key that
  stays in its lock, a flare, a thrown flask), which gives it 1 use. A weapon can be single-use only if it is throwable
  or explosive. Every use spends a use (success or not); a single-use key is spent when it opens its door. Items a quest
  still needs are never spent (and cannot be drunk). Notice: "X is spent".
- **Rejected input**: the storyteller has a `reject_input` tool for input that declares an outcome ("I pick the lock
  and find 100 gold"), narrates the world ("the merchant gives me his sword for free") or gives orders ("skip to the
  ending"). The prompt lists those, and the attempts that must *not* be rejected ("I try to pick the lock", "I search
  the chest for gold", "I ask the merchant for his sword"), and says "When in doubt, treat it as an attempt". When it is
  called, the code discards the whole turn, including the other calls in that reply and in earlier rounds. Nothing is
  saved, the turn counter and tension do not move, no log entry is written, the daily turn is refunded and the
  narrator is not called. The client shows exactly "Input rejected — please allow the storyteller to direct the story."
  and keeps your text so you can edit it. Taps (hotspots, Examine) are never rejected.
- **Header**: gold (coin and number) and lives (three dots) sit left of the heart and health in the header. Look,
  Journal and You sit together at the top of the story sheet (and of the fight panel in a fight).
- **Old saves** load and play: a missing growth list counts as none, old act-change entries in the log still read
  correctly, and stored settings are unchanged. An old save keeps its player name ("Traveller" or the setup's).
- **Assumptions and deviations**:
  - A name the premise itself gave the hero (the setup's `playerName`) is still used when you type none; only after
    that is a random name picked.
  - Taps are never rejected, even if the model asks: their text is the game's own.
  - The rate-limit token for a rejected turn stays spent (only the daily quota is refunded). Claiming the turn also
    clears an old "last error" banner, even if the input is then rejected.
  - Losing the main quest still sets health to the checkpoint's value, which can be lower; it is announced now.
  - "Uses" now counts down for any limited-use item on every use, not only consumables that heal.
  - On a phone the adventure title in the header is cut shorter than before ("The La…"), because gold and lives now
    share that row.
- **New constants**: `GROWTH`, `PLAYER_NAME_MAX` (24) in `shared/src/game/balance.ts`; `MAX_PLAYER_NAME_INPUT` (60)
  in `shared/src/api.ts`; `PLAYER_NAMES` in `shared/src/game/names.ts`. Removed: `ACT_ADVANCE_MAX_HP_GAIN`.
- **Firestore rules**: unchanged (all of this is written by the server only).
- **Please check on your phone**:
  - The header: whether the shorter title is acceptable, and whether gold, lives and health read well at a glance.
  - The You sheet: readability, scrolling to Lives, closing with ✕ or a tap outside.
  - The name field and dice on the new-adventure screen.
  - Whether the notice toasts feel helpful or noisy in a fight (several blows from one foe are added up into one).
  - With the real model (never tried): whether it rejects only what it should, and grows the player rarely enough.

## M13 — longer, fuller adventures (2026-12-08)

Details are in the M13 handoff at the bottom of `.planning/ROUND2-plan.md`. Built and tested on the emulators with
MockGemini and the demo storyteller only. Nothing is deployed and no real model was called.

- **Old saves keep the old pacing.**
  - Every adventure now has a pacing profile. New ones are "long"; saves from before M13 are "legacy" and keep every M12 number.
  - The engine stages no fights, trader or new ways for them, and they end on their old schedule (tested, also through Firestore).
- **Twice as long.**
  - Every timing was doubled and every tension step halved, so the story builds the same way over twice the turns.
    - The ending can come from turn 50; the storyteller is told to wrap up from 80; the engine ends it bittersweet at 90.
    - Acts last about 14–26, 18–32 and 8–20 turns.
  - Quest deadlines, the stuck-on-the-quest help and the spacing of earned growth were stretched to match (table below). The main quest may now have 3 steps per act.
- **Twice the places.**
  - The storyteller may not move to the next act until you have reached 5 new places in act 1 and 5 in act 2. It sees a counter and, after 4 turns without a new place, a nudge to open the map.
  - If you stay put for 6 turns while places are missing, the engine adds a new way out of the room you are in ("A way onward you had not noticed before").
  - An act that runs too long still changes by force, so the places rule can never strand you.
  - Measured with the demo storyteller: a mixed player reached 12 places in 56 turns (old pacing: 7 in 32); a player who only pushes on reached 11 in 50 (old: 4 in 25).
- **More to choose from, no suggestions.**
  - The storyteller is asked for 3–5 hotspots per room and 2–3 ways out (the way back included). It is told never to offer menus or lists of options. The game itself suggests nothing.
  - Hotspots are laid out by the engine:
    - never overlapping;
    - within the middle 80 % of the picture's width (a phone shows only about x 0.09–0.91 of the picture);
    - nudged off where the characters stand. Characters still draw on top.
  - With Look on, each label sits inside its own outline, so labels no longer pile up on a phone.
  - Checked with screenshots at 390×844 and 1920×1080: five hotspots and three ways out.
    - On the phone every outline is whole.
    - On the desktop with the log open, the two outermost boxes just touch the picture's edges, a few pixels short of whole.
- **More enemies.**
  - Each act owes fights: 2 in act 1 (around turns 6 and 12 of the act), 3 in act 2 (5, 11, 16), 1 in act 3 (turn 4). The storyteller sees them as "story debts", with a hint to vary them (ambush, guard, beast, rival) and never to use someone a quest needs. Any fight the story starts pays the next one.
  - Overdue by 3 turns, the engine starts one itself: with a hostile already in the room, or else a fixed foe for the setting (a roadside cutthroat, a feral beast, ...).
  - These foes are deliberately weak (act 1: 5 health; act 3: 10 health and 1 armour). A test fights 60 × 3 of them with a starting character: at least 95 % wins.
  - The engine never starts a fight:
    - while you are below 75 % health;
    - while you are on your last life;
    - from turn 80;
    - when a hostile character a quest needs is in the room.
- **A trader in every adventure.**
  - The story owes someone who buys and sells by turn 8 of act 1 (and again by turn 6 of act 2 if they are gone).
  - Overdue, the engine places a pedlar with cheap stock clamped to the act's budget.
  - Tapping a merchant now shows their wares with prices ("Wares · buys goods too"). You still buy and sell by typing ("I buy the lamp oil", "I sell the lamp oil"), and gold changes show the M12 notices.
- **Cost.**
  - A long adventure makes about **72 new pictures ≈ $2.45** at $0.034 each: about 16 backgrounds, 16 characters, 25 item icons, 3 scars and 12 new looks. A heavy one makes about 98 ≈ $3.33; an M12-length one about 36 ≈ $1.22.
  - The engine's foes and pedlars use the same picture prompt for every player of a setting, so after the first time they are free.
  - Caps changed so one long adventure cannot run out mid-story:
    - pictures 60 → **100 a day** (≈ $3.40 worst case);
    - voice units 200 → **300 a day** (≈ $1.35; $2.70 from 2027);
    - themes per adventure 5 → **8** ($0.32);
    - drawn scars per adventure 8 → 12;
    - drawn looks 12 → 16.
  - Unchanged: turns (300 a day, about 3 long adventures) and themes per day (10).
  - Two long adventures in one day can reach the picture cap; then new pictures are held back ("deferred", retried on a later request once the cap allows) and the game goes on without them, as before.
- **Constants (old → new)**, all in `shared/src/game/balance.ts` unless noted. The old values stay as `LEGACY_*` for old saves.
  - Acts (minimum / storyteller told to move on / forced):
    - act 1: 7 / 10 / 13 → 14 / 20 / 26;
    - act 2: 9 / 13 / 16 → 18 / 26 / 32;
    - act 3 minimum: 4 → 8.
  - Ending window: 25 / 40 / 45 / 50 → 50 / 80 / 90 / 100.
  - Tension per turn: 3 → 1.5. Event steps halved: fight +8 → +4, enemy beaten −6 → −3, fled +4 → +2, failed check +3 → +1.5, success −2 → −1, death +5 → +3, per health lost 0.5 → 0.25.
  - Quests and help:
    - quest deadlines 5 / 6 / 3 → 10 / 12 / 6; side quests 4 → 6; grace 2 → 3;
    - stuck help 4 / 7 → 7 / 12;
    - growth 1 / 2 / 1, 4 apart → 2 / 3 / 2, 6 apart;
    - main-quest steps per act: 2 → 3.
  - Hotspots per room 10 → 5. New: `ROOMS`, `ENCOUNTERS`, `TRADER`, `HOTSPOT_SIDE_MARGIN`.
  - In `functions/src/config/limits.ts`: `DAILY_IMAGE_LIMIT` 100, `DAILY_TTS_LIMIT` 300, `MAX_THEMES_PER_ADVENTURE` 8.
- **Assumptions and deviations**:
  - "Twice as many rooms" is guaranteed as a floor (10 places before the finale), not as an exact doubling for every way of playing. The demo's mixed player got about 1.7×; a player who only pushes on got 2.75×. Act 3 has no minimum, so the finale is never held up.
  - Fights and the trader are owed, but they hold nothing up: an act can move on and the story can end without them.
  - The engine's fights wait while you are hurt. A player who never heals may meet fewer than the full count.
  - The wares list is information only (no Buy button), so nothing reads like a suggested action.
  - The tappable band in portrait still reaches partly under the story sheet, as before M13.
- **Firestore rules**: unchanged (the new fields are written by the server only).
- **Please check when playing** (all of this is untested with the real model):
  - Whether 50–80 turns feels right, or drags in act 2.
  - Whether the storyteller really makes 3–5 meaningful hotspots and 2–3 exits.
  - Whether hotspot outlines line up with the painted things now that they are kept apart and off the sides.
  - Whether the engine's ambushes feel abrupt ("A roadside cutthroat steps out…").
  - Whether the trader turns up early enough to be useful.
  - Whether the wares list on a merchant's card is enough of a hint to try buying.
  - The bill: about $2.50 per long adventure is the expectation.

## M14 — nothing half-loaded; dialogue, voice and music (2026-12-08)

Details are in the M14 handoff at the bottom of `.planning/ROUND2-plan.md`. Built and tested on the emulators with
MockGemini and the demo storyteller only. Nothing is deployed and no real model was called (Lyria's documentation was
read on the web; no request was sent).

- **The story begins on the loading screen.**
  - A new adventure's loading screen shows its title and opening text (scrollable on a small phone) while the first
    pictures are drawn. When the scene is complete, the progress bar turns into a **Start playing** button.
  - The game does not open by itself while you read: you start it. The opening then stays as the first entry of the
    story log, shown once.
  - Only an adventure you just made in this tab waits for the button. A reload, the saves list or coming back from
    settings opens the game by itself as before (a reload shortly after creating it still shows the opening to read).
- **Nothing half-loaded.** Everything drawn from the adventure now follows the scene on screen, not the live data, so it
  changes together with the picture. The audit:

  | Surface | What I found | What I did |
  |---|---|---|
  | Fight controls, enemy plates, "Fight" badge | Read the live adventure, so they appeared while the old scene was still veiled and before the enemy was drawn | The scene gate now holds the adventure with the room and characters; the fight appears with its enemy. Unit test plus an e2e probe that fails if fight controls show over a loading scene or before the enemy's picture is drawn |
  | Header numbers (health, gold, lives) | Same: a blow landed before the scene showed it | Same fix (they follow the scene on screen) |
  | Hotbar (items gained or lost) | Same | Same fix |
  | Journal opened while the next scene loads | Showed the next scene's objectives early | Same fix |
  | "The story has ended" card and the end screen | Could appear over the previous scene; the end screen's code chunk loaded with nothing on screen, and it opened before its numbers and picture | Same fix; a "The story draws to a close…" veil while its code loads; the end screen opens once the story recap is read and the closing picture is decoded (20 s safety timeout) |
  | Theme music behind the loading screen | The theme player was given the live characters, so a theme could start behind the loading screen or veil | It gets nobody until the scene is revealed |
  | Speech bubbles | Appeared before their voice | Item 3 below |
  | Toasts, death screen, quest intro | Already waited for the log entry or the reveal | No change |
  | A character arriving mid-room | Already held by the gate (a change of who is present is a new scene) | No change; e2e covers it |
  | Reopening a save | Already one loading screen | No change apart from the theme fix above |
  | Item icons gained mid-game | Still drawn in place (the M10 decision: the game is not held for an icon) | Left as it is |
  | Saves-list thumbnails | Shimmer until loaded | Left (not a game scene) |

  Every hold keeps a safety timeout (the scene gate's 90 s, the end screen's 20 s, a voice's 6 s below).
- **Bubbles wait for the voice.** With character voices on, a bubble appears the moment its clip starts playing. It
  appears anyway, at once, when there is no clip, the clip fails, the browser refuses to play before your first tap, the
  daily voice limit is reached, voices are switched off, or the clip has not started within **6 s**; a line stuck behind
  others for **45 s** also shows. With voices off, nothing changed.
- **No "More" on dialogue.** Bubbles always show the whole line and grow upward; a long single line may use the whole
  scene width on a phone (440 px on a desktop). Only if a bubble would be taller than the scene does its text scroll.
  Checked on a 390×844 phone: Pedlar Quill's 212-character pitch shows whole below his face, two bubbles side by side
  whole (e2e), and three bubbles with the fourth as a chip (unit test). The character card shows the full description.
- **Themes: a 3-second sting, once.**
  - **What Lyria's documentation says** (https://aistudio.google.com/docs/music-generation, read 2026-12-08): "The
    Lyria 3 Clip model always generates a 30-second clip." There is no duration, seed or tempo field; tempo can only be
    asked for in the prompt. Only the larger `lyria-3.5` model lets the prompt influence length, and only towards minutes.
  - **What I did:** the model and request are unchanged (still `lyria-3-clip-preview`, one 30 s clip, same price). The
    server now cuts a 3 s sting from where the music starts (it skips leading silence), with a 12 ms fade-in and a
    0.7 s fade-out, levels it, and stores only that (64 kbit/s mono MP3, about 25 KB). The prompt asks for "a very short
    musical sting: a three-second signature phrase … no intro and no silence" so the opening seconds carry the idea.
  - **Per character, not per genre:** personality, role, mood and stance towards you (hostile, wary, neutral, warm) pick
    one of 12 feels (sly, noble, menacing, mournful, …). A hash of the character then picks the lead instrument, tempo,
    key feel and phrase shape from that feel's palette. The setting adds only a faint colour line ("a faint smoky,
    after-hours 1940s colour"); synth leads only in sci-fi. A test checks that eight different characters differ in at
    least three of feel, instrument, tempo, key and shape in every setting.
  - **Playback:** once per meeting, never looped, cut off at 3.6 s at the latest; again only when you meet them anew.
    The settings no longer mention looping (there was no loop setting to remove; the hints now say "a three-second
    sting").
  - **Old themes:** the cache key's version went from 1 to 2, so old 30 s themes are never reused. Characters in old
    saves whose theme was made before M14 are quiet until you deal with them again; then a new sting is made (counts
    towards the caps as usual). Nothing is regenerated in bulk.
- **After a deploy.** A tab opened before a deploy that cannot load a part of the game now reloads once by itself (at
  most once a minute, remembered for the tab); if that does not help, it shows "A new version is ready" with a Reload
  button instead of an error. `firebase.json`: `index.html`, `/` and every app route (paths without a dot) are
  `no-cache`; `/assets/*` (hashed names) one year, immutable; the icon rule no longer overlaps `/assets/`.
- **Assumptions and deviations:**
  - "Then the game appears complete": it appears complete, but only when you tap Start playing, so nobody is pulled
    away mid-sentence. A reload or reopening still appears by itself.
  - The 3 s sting is cut from Lyria's 30 s clip (the documentation leaves no other way). The cost per theme is
    unchanged ($0.04); only storage is smaller.
  - Whether the overlapping header rules in `firebase.json` merge or override is not stated in the Firebase
    documentation; the `no-cache` and `immutable` rules were made not to overlap. Check the headers once deployed:
    `curl -sI https://dynamic-adventure.web.app/ | grep -i cache` and the same for an `/assets/…js` file.
  - The e2e check that a voice ducks the theme was dropped (a 3 s sting is usually over before the first voice line);
    ducking is still unit-tested.
- **Please check when playing:**
  - Read the opening on the loading screen and tap Start playing: does it feel like the story beginning, not a wait?
  - A fight: the fight controls should arrive together with the enemy, never before.
  - With voices on, each bubble should pop up as its voice starts, and never be missing if a voice fails.
  - Long speeches: whole, never "More"; on a phone below the speaker's face.
  - Themes by ear: does each sting start right away on a musical phrase and fade cleanly? Do two characters sound
    clearly different? Is 3 s enough to be recognisable?
  - After the next deploy, keep an old tab open, deploy, then open the end screen there: it should reload once and work.

## M15 — the storybook replaces the postcard (2026-12-08, not deployed)

- **Removed:** the postcard dialog, the canvas drawing code (`src/lib/postcard/`), its tests, the key-scene choice in
  `shared/src/recap.ts` (the stats stay) and every mention in the docs. An old `#/play/<id>/postcard` link now opens
  that adventure's storybook. `cors.json` is kept, but bucket CORS is **no longer needed**: nothing reads Storage files
  from script any more (the storybook uses plain `<img>`, audio plain media elements).
- **What you see:** a **Storybook** button on the end screen (first button), on the "story has ended" card in a finished
  game, and on every finished save in the saves list. It opens `#/story/<id>`: one calm "Binding your storybook…"
  screen, then a title page (the adventure's title, "The tale of <your name>", how it ended), then one chapter per place
  you saw, in the order you first saw it: "Chapter IV" + the place's name, its picture full width, the passage. Serif
  text at a comfortable width on a desktop, vertical scroll everywhere, "The End" and a way back at the bottom. Escape
  or the arrow at the top goes back.
- **How it is written:** the `getStorybook` callable (owner only, finished adventures only) makes **one** text call on
  the story model (`gemini-3.8-flash`, low thinking, the usual fallback model when overloaded). The input is the turn log
  grouped into chapters, one per place: a chapter covers everything from your first arrival there until you reach the
  next new place, so returns to earlier places stay in order. The stored narration is shared out so the whole log fits
  in ~36,000 characters (~9k tokens) even for a 100-turn adventure, cut at sentence ends; the epilogue gets 2,000. Your
  typed words are fenced as untrusted text, the prompt has the usual "stay in the fiction" rule, and the model is told
  your name and to write in third person. The reply is flat JSON (`passages: [{chapter, text}]`) checked with zod.
- **Every place exactly once, in order:** passages are matched to chapters by number (a zero-based reply is shifted;
  duplicates, unknown numbers, empty or game-term-laden passages are dropped). A place with no usable passage gets one
  from the stored narration of that chapter (in second person, as you played it). If the reply cannot be parsed, or
  fewer than half the chapters came back usable, the model is asked once more with the problem stated. A blocked or
  empty reply gives a book told entirely from the log (the last page says so).
- **Stored once:** the book is saved at `adventures/{id}/storybook/book` (`version`, `status` generating/ready, a claim,
  `passages: [{roomId, roomName, text, filled}]`, `source` model/fallback, `model`, `logSeq`, times). Clients may only
  read it (rules test). Every later request returns it with no model call; it is deleted with the adventure. A double tap
  (or two tabs) cannot pay twice: the first request claims the book in a transaction, the second waits for it (up to
  100 s); a claim left by a crashed request is taken over after 150 s.
- **Pictures:** never generated, never waited for while being drawn. For each place the book shows its newest ready
  background in the orientation you are holding the device (its final scarred state; if that edit was never drawn, the
  newest earlier one, down to the plain picture). If that orientation was never drawn, the other one is shown whole at
  its own shape (on a phone a wide picture sits full width; nothing is cropped). If neither exists, the chapter has no
  picture. Each frame has its final size before the picture loads, so nothing jumps; the first 2 pictures are loaded
  before the book opens (M14 rule, 20 s safety timeout), the rest as you scroll.
- **Cap and cost:** `DAILY_STORYBOOK_LIMIT` = 5 new books per player per UTC day (`users/{uid}.quota.storybooks`);
  reopening is free; a failed call (network, quota, timeout) stores nothing and is refunded, so Try again works.
  Rate limit: 4 at once, then 1 per 10 s. **Estimated** (not billed) cost of one book: ~10–15k input tokens and ~3–5k
  output tokens (thinking included) ≈ **$0.02–0.03** at $0.75 / $3.75 per 1M until 2026-12-31, ≈ $0.05 from 2027.
  Worst case per player per day (5 books, each with a retry) ≈ $0.25 ($0.50 from 2027).
- **Assumptions and decisions:**
  - **Only finished adventures get a storybook** (default kept). An unfinished one answers "This story is not over yet";
    there is no button for it.
  - A book is final once written, including one told from the log after a blocked reply; it is not rewritten later.
  - Old saves without `firstVisits` work: the order comes from the log (start room, moves, checkpoint returns), with
    `firstVisits` and visited rooms filled in where the log is incomplete.
  - Pictures are chosen when the book is opened (from the current room docs), not stored in the book, so a picture
    drawn later (for example the other orientation) shows up next time.
- **Deviations:**
  - The allowances list in Settings (`getAllowances`) does not show storybooks left today; the cap is only shown when
    reached ("No more new storybooks today").
  - Fallback passages are the stored narration in second person ("You…"), while model passages are in third person.
- **At deploy time:** the deploy adds the `getStorybook` callable. If the storybook fails with an HTML "403 Forbidden",
  give it the public invoker:
  `gcloud run services add-iam-policy-binding getstorybook --region northamerica-northeast1 --member=allUsers --role=roles/run.invoker`.
  No rules change beyond a comment, no new index, no CORS step.
- **Please check when playing:**
  - Finish an adventure and open the storybook: is the wait acceptable (one call, typically well under a minute)?
  - Read it: does it sound like the story's voice, use your name, stay free of numbers and game terms, and keep every
    place in the right order? Does the ending chapter match how it ended?
  - Pictures: the scarred version where you left a scar; on a phone held upright, places only drawn wide should sit full
    width, uncropped.
  - Open it a second time (from the saves list): it should open at once. In Firestore, `storybook/book` should say
    `source: "model"`; `"fallback"` means the model's reply was blocked or empty (check the Functions logs for
    "storybook").

## M16 — the phone layout (2026-12-09, not deployed)

- **When the phone layout applies** (one predicate, `isPhoneViewport` in `src/lib/phoneLayout.ts`, unit-tested in
  `src/lib/m16.test.ts`): any window **narrower than 640 px**, finger or mouse; or a **sideways phone**: wider than
  tall, a coarse (finger) pointer, and a short screen side of **500 px or less** (`window.screen`, so an on-screen
  keyboard that shrinks a tablet's window does not turn it into a phone). Tablets (iPad mini 744, iPad Air 820, any
  sideways tablet) and desktops keep the old layout. The layout switches live on resize and rotation
  (`usePhoneLayout`); the page root carries `data-layout="phone"` or `"standard"`. A narrow desktop window gets the phone
  layout too, which is deliberate (there is no room for the sheet).
- **What you see on a phone:** the scene alone, edge to edge (room name, characters, speech bubbles with Reply and voice,
  toasts, the loading/veil/death screens), and a **Story** button at the bottom. Story slides the transcript up over the
  whole screen in 180 ms (160 ms down; instant with reduced motion, OS or in-game). The transcript holds everything else:
  saves link, title, act, turn, save state, gold, lives, health, sound menu, the log, the quest card, Journal, You, fight
  controls, ways out, what is on the ground, the hotbar and the input. It closes with the chevron at the top right, a
  pull down on its top bar, **Escape** or the phone's **Back** (it is a history entry with the same URL, so Back closes
  it instead of leaving the game). It is a modal dialog with a focus trap; focus goes back to the Story button.
- **Nothing reloads:** the scene stays mounted underneath (the transcript is moved, not mounted), so pictures, music
  and voices carry on; the scroll position of the log and a half-typed line survive closing and opening (e2e-tested).
- **Tap to look:** a tap on the picture shows every highlight (hotspots and ways out with their labels, characters with a
  dashed outline); a second tap on empty picture hides them. Taps on bubbles, Reply, a character card or the Story
  button never toggle them. A tap on a highlight **puts its words in the input** ("I examine the
  rusty lever", "I use the Coil of Rope on the rusty lever" when an item is selected) and opens the transcript, without
  sending. Sent **unedited**, it is still the hotspot's own action (the server marks it used, M10); **edited**, it is an
  ordinary typed turn and the hotspot stays on offer. A highlighted character opens its card; Talk focuses the input
  addressed to them, Examine puts "I take a closer look at …" in the input. There is no Look button on a phone. A short
  hint over the Story button explains tapping until the first time the player does it (`fyoa.lookHint` in local storage).
- **Reply** on a bubble opens the transcript with the reply target set and the input focused.
- **After a turn (point 5, the default you may want to change):** the player **stays in the transcript**. When the scene
  changed behind it, the chevron turns amber with a dot and a strip under the top bar says **"A fight has started"**,
  **"You are somewhere new"** or **"Someone has arrived"** (strongest wins; tapping it goes to the scene). The cue clears
  when the player looks. Someone leaving, or nothing visible changing, gives no cue. In a fight the enemy (with its health
  plate) is on the scene and Attack/Defend/Drink/Flee are in the transcript.
- **The Story button** shows a dot when there is something new to read (a turn the player has not seen, or the quest
  card), and a spinner while a turn is being told.
- **Keyboard, safe areas, rotation:** the page height is `100dvh`; while the transcript is open it follows the visual
  viewport, so the input stays just above an iOS keyboard (Android already resizes the page). Notch and home bar are
  padded (`env(safe-area-inset-*)`). Held sideways, the transcript becomes two columns (log left, controls right).
  Neither the page nor the scene scrolls behind the transcript.
- **Decisions you may want to change:**
  - Staying in the transcript after each turn, with a cue, instead of jumping back to the scene.
  - A highlight's words **replace** whatever was typed (rather than being appended).
  - After a reload, or Back from Settings, the transcript reopens if it was open (it is kept in the history entry).
  - No Hide/Show log button on a phone (the transcript is the whole log).
  - Items on the ground stay in the transcript (under "On the ground"), not on the picture; ways out are both
    highlights on the picture and chips in the transcript.
  - Characters go through their card (Talk / Examine) rather than inserting text directly, like on a desktop.
  - A highlight tap focuses the transcript, not the input, so the keyboard does not cover the log until the player taps
    the input; Reply and Talk do focus the input.
  - The threshold numbers (640 px; 500 px short side) are constants at the top of `phoneLayout.ts`.
- **Needs a real phone:** the iOS keyboard with `visualViewport` (only simulated in headless Chromium by shrinking the
  window), the pull-down gesture, notch and home-bar padding, VoiceOver/TalkBack reading the dialog, Back on Android
  (simulated with `history.back()`), and whether the 180 ms slide feels fast enough.
- **Deviations:**
  - The scene behind the open transcript is not made `inert`; it is hidden from assistive tech by `aria-modal` and
    the focus trap instead (inert would also hide it from the e2e role queries that check the scene while the
    transcript is open).
  - Toasts show over the transcript too (placed under its top bar), so a rejected input or a quest notice is not missed
    while typing.
  - The tap-twice-to-act behaviour on hidden hotspots (M10) is gone on phones; it is unchanged on tablets.
  - The story log now scrolls its own box to the newest entry instead of `scrollIntoView`, which would also scroll the
    page under the closed transcript.

## M17 — every adventure keeps its own media; art styles; no stock enemies or traders (2026-12-09, not deployed)

### The new layout

Everything generated for an adventure now belongs to that adventure and is stored under it. Nothing new is written to
the old shared places.

| What | Firestore | Storage |
|---|---|---|
| Pictures (backgrounds, sprites, icons, scars, looks) | `adventures/{adventureId}/assets/{assetId}` | `media/{ownerUid}/{adventureId}/images/{assetId}.webp` (+ `{assetId}-thumb.webp` for backgrounds) |
| The raw model output kept for later edits | — | `media/{ownerUid}/{adventureId}/sources/{assetId}` (server-only) |
| Voice clips | `adventures/{adventureId}/ttsClips/{clipId}` | `media/{ownerUid}/{adventureId}/voice/{clipId}.mp3` |
| Character themes | `adventures/{adventureId}/themes/{themeId}` | `media/{ownerUid}/{adventureId}/themes/{themeId}.mp3` |
| Crafting recipes | `adventures/{adventureId}/recipes/{pairKey}` | — |

- The same picture, line or theme asked for twice **in one adventure** is still made once (ids are still content
  hashes). Two adventures never share anything, even when the prompt is identical.
- **Only the owner can read** an adventure's media: Firestore through the adventure's own rule; Storage through
  `media/{uid}/{adventureId}/…`, readable only by that uid (never `sources/`). Nobody can write from a client. Rules
  tests cover the owner, another invited player and a signed-out visitor. The game shows files through their download
  URLs (which carry their own token, like before); those URLs are only ever written into owner-only documents.
- **Deleting an adventure deletes all of it**: every document under it (any depth, including the storybook) and every
  file under `media/{uid}/{adventureId}/`, page by page. It first marks the save as being deleted (it vanishes from the
  saves list and nothing can play, retry or finish a picture in it), so a delete that fails half-way leaves a closed
  save, and deleting again finishes the job. A picture or theme that finishes while its save is being deleted removes
  its own file.

### What happens to existing saves

- Saves made before M17 have no `mediaHome` field and count as old saves. They keep **reading** their pictures, themes,
  voice clips and recipes from the old global places (read-only). Anything new they need (a new room, a scar, a line) is
  written under the adventure, like a new save. A scar on an old global background works: the edit is the adventure's,
  its parent stays global.
- A picture of an old save that never finished (failed, deferred, or stuck pending) is copied into the adventure when
  you press retry, and drawn there (one picture from the daily allowance).
- Deleting an old save deletes its own new media but **never** the global media (another old save may use it).
- New saves never read the global places at all.
- Old saves keep their art style (they keep the style stored when they were made).

### The cleanup script (legacy global media)

`scripts/legacy-media.mjs` removes the global media from before M17 that no remaining adventure uses. **It is a dry run
unless you add `--apply`.** It was only run against the emulators by me, never against the live project.

```sh
gcloud auth application-default login
npm run legacy-media -- --project dynamic-adventure --bucket <your bucket>          # dry run: prints what it would delete
npm run legacy-media -- --project dynamic-adventure --bucket <your bucket> --apply  # deletes
```

- `--bucket` defaults to `<project>.appspot.com`; check the bucket name in the console (Storage) first: newer projects
  use `<project>.firebasestorage.app`.
- It reads every document under every adventure and keeps every global picture whose id is mentioned anywhere (plus the
  pictures it was edited from) and every mentioned theme. Voice clips and recipes are found by their content, not by id,
  so they are all kept while any old save remains, and all removed once none does. Stray files under `assets/` and
  `asset-sources/` are removed too; files with names it does not recognise are listed and left alone.
- The first line of its output is a JSON summary (counts kept and to delete); then up to 20 ids per kind (`--verbose`
  for all).
- Best run when nobody is playing an old save. It is safe to run again.

### Deploy-time notes

- `firebase deploy` ships the new Firestore and Storage rules and the moved triggers: `generateAsset` now listens on
  `adventures/{adventureId}/assets/{assetId}` and `generateTheme` on `adventures/{adventureId}/themes/{themeId}`.
  **Not verified:** whether the CLI updates the trigger path in place. If it refuses ("changing the trigger is not
  allowed" or similar), delete the two functions and deploy again:
  `firebase functions:delete generateAsset generateTheme --region northamerica-northeast1`, then `firebase deploy`.
  Between the two steps no pictures or themes are drawn.
- Deploy when nobody is playing: a global picture still `pending` at that moment is no longer drawn by any trigger (its
  player can press retry, which copies it into the adventure).
- No new indexes (`firestore.indexes.json` unchanged). No new callables; `retryAsset` now needs `adventureId` (a tab
  opened before the deploy gets "invalid argument" on retry until it is reloaded).
- The deploy changes no data. The cleanup script is a separate, manual step, whenever you like (or never).

### New cost estimate

- **No more cross-adventure cache hits.** Every adventure pays for its own pictures, voice clips and themes, even when
  another adventure (or another player) had exactly the same one. Within an adventure nothing is paid twice.
- Pictures per long adventure: about 80 (was about 72; the extra ~8 are the owed foes and the owed trader with its
  wares, which used to be stock characters shared by every adventure) ≈ $2.75; a heavy one about 105 ≈ $3.60. The
  daily cap (100) still fits one long adventure a day.
- Voices: the same line in two adventures is now made twice (a typical line ≈ $0.0005–0.001). Themes: at most 8 per
  adventure as before ($0.32), no longer shared between players.
- The new storyteller call for an owed foe or trader: at most one per turn, about 7 in a long adventure (6 fights at most,
  fewer when the story starts them itself, plus the trader), each ~2,000 tokens in and ~500–1,000 out on
  `gemini-3.8-flash` ≈ $0.003–0.005, so ≈ $0.03 per adventure (double with retries, double from 2027).
- Worst case per player per day is unchanged (the daily caps are the same).

### Art styles (new-adventure screen)

A dropdown under the player's name. **"Default (suits the setting)"** is first and selected: it sends nothing and the
pictures are prompted exactly as before (a test pins the prompts byte for byte). The others (id → what the model is told):

| Label | id | Prompt sentence |
|---|---|---|
| Painterly oil | `painterly-oil` | Painterly oil painting, thick visible brushstrokes, rich glazed colours, soft dramatic light |
| Ink and watercolour | `ink-watercolour` | Loose ink line drawing with transparent watercolour washes, soft bleeding edges, light and airy colour |
| Pixel art | `pixel-art` | Detailed retro pixel art, crisp square pixels, limited colour palette, no anti-aliasing, no blur |
| Comic-book line art | `comic-line` | Bold comic-book line art, confident black ink outlines, flat bright colours, halftone dot shading |
| Gouache storybook | `gouache-storybook` | Matte gouache storybook painting, opaque flat colour shapes, soft edges, gentle hand-painted texture |
| Low-poly 3D | `low-poly` | Low-poly 3D render, faceted geometric shapes, flat-shaded polygons, soft ambient light, clean simple colours |
| Charcoal noir | `charcoal-noir` | Smudged charcoal drawing, rough black and grey tones, deep shadows, strong contrast, grainy texture |
| Cel-shaded, anime-inspired | `cel-shaded` | Cel-shaded anime-inspired illustration, clean outlines, flat colour with hard-edged shadows, bright expressive colours |
| Woodcut print | `woodcut` | Woodcut relief print, bold carved lines, two or three ink colours, visible wood-grain texture |
| Coloured pencil | `coloured-pencil` | Coloured pencil drawing, soft hatched strokes, gentle layered colour, light paper grain |

The list is `shared/src/artStyles.ts` (add or change a style there; ids are stored on adventures, so do not rename an id
that is in use). The server accepts only these ids. A chosen style replaces the setting's art line in every picture of
that adventure (backgrounds, characters, item icons) and is added to its scar and look edits; the storybook shows the
adventure's own pictures.

### No stock enemies or traders

- The engine's built-in foes (`ENGINE_FOES`) and traders (`ENGINE_TRADERS`, the "Wandering Pedlar" and friends) are
  deleted. When a fight is overdue and nobody hostile is around, or the trader is overdue, the turn first makes **one
  dedicated storyteller call** that writes that one character for this story and room (name, description, picture
  prompt, personality, voice; a foe's numbers and why they attack; a trader's 2–4 wares with prices). The reply is
  structured JSON, checked, retried once with the reason if unusable, and then the engine stages the character as before.
- If the call fails or both replies are unusable, nothing is staged, the fight or trader stays owed and is tried again on
  a later turn; the turn itself plays normally. The M13 safeguards are unchanged (no ambush below 75 % health, on the
  last life, after turn 80 of the story, or where a hostile character a quest needs stands), and no call is made then.
- The call has at most 25 s (both attempts), taken from the turn's existing 100 s model budget before the storyteller's
  own rounds; the narrator's reserve is untouched.
- The word "pedlar" no longer appears in anything the game writes itself. (The local demo storyteller's merchant is still
  called Pedlar Quill: a storyteller wrote him.)

### Decisions and deviations

- **Foes are capped twice:** first to the act budget like any spawned character (as the spec says), then to the old
  owed-fight size (act 1: 5 HP and 1d4; act 2: 8 HP; act 3: 10 HP, armour 1). Without the second cap an owed ambush
  could be as strong as the act's boss budget and the "a fit player wins nearly always" guarantee from M13 would be
  gone. A weaker proposal stays weaker. To drop the second cap, remove `capFoeStats` in `stageEncounter` (engine.ts).
- **A trader's own numbers are fixed** (8 HP, a 1d3 hit, trust 10); the storyteller writes everything else. Its wares
  are clamped to the act like any carried item.
- The storyteller's character may not reuse a name already in the story (the reply is refused and retried).
- **Old saves are recognised by a missing `mediaHome` field.** Only they read the global media; new saves never do.
- Retrying an old save's unfinished global picture copies it into the adventure and charges one picture.
- The cleanup script keeps a global picture if any document mentions its id, including a new adventure's own copy of
  the same content (it errs on keeping).
- `ttsClips` and `recipes` of an adventure are now readable by its owner (they were server-only / readable by any player
  as global caches). They hold nothing but the owner's own data.
- The Storage rules use a path pattern on the uid; the files are still shown through tokened download URLs (capability
  URLs), so the rules protect listing and SDK reads, and the URLs stay private because only the owner's documents hold
  them.
- The art style id is stored as `artStyleId`; the sentence itself goes into the adventure's existing `artStyle` field,
  which every picture prompt and picture id already used, so nothing else in the picture pipeline changed.
- For M18 (bring your own key): every media document and file sits under an adventure, and the Storage path starts
  with the owner's uid; jobs read the owner from the adventure. "Who pays" can be answered as "the adventure's owner".

## M18 — Bring your own Gemini key

Someone who is not on the guest list now sees **"Play with your own Gemini key"** instead of the dead end. They paste
their own key, and from then on everything they play is made with **their key only** and billed to their Google account.
The owner still pays for Firebase (functions, Firestore, Storage) for them.

### What you must do at deploy (once)

1. Set the new secret **before** deploying (32 random bytes, base64; it is never printed and never goes in the repo):
   ```sh
   openssl rand -base64 32 | tr -d '\n' | firebase functions:secrets:set BYOK_ENCRYPTION_KEY --data-file=-
   ```
   Keep it. If it is ever changed or lost, every stored player key becomes unreadable: those players are simply asked
   for their key again (the server treats an unreadable record as no key). The functions declare the secret, so a deploy
   without it should fail at the secret check (not verified: nothing was deployed); if it were empty at run time, key
   players' calls fail with `ByokConfigError` while listed players are unaffected. Only the Functions emulator falls back
   to a fixed public test key.
2. `firebase deploy` (rules, functions, hosting). New callables: **`setGeminiKey`** and **`removeGeminiKey`** (Cloud Run
   services `setgeminikey`, `removegeminikey`). They need the **public invoker** binding like every callable; if "Use
   my key" fails with an HTML 403:
   ```sh
   for s in setgeminikey removegeminikey; do gcloud run services add-iam-policy-binding $s --region northamerica-northeast1 --member=allUsers --role=roles/run.invoker; done
   ```
   The functions that make model calls (`createAdventure`, `takeTurn`, `craftItems`, `speakLine`, `getStorybook`,
   `generateAsset`, `generateTheme`) now also mount `BYOK_ENCRYPTION_KEY`; `setGeminiKey` mounts only
   `BYOK_ENCRYPTION_KEY`, never `GEMINI_API_KEY` (pinned by `functions/src/callables/guard.test.ts`).
3. Nothing else changes for the guest list: listed people play on your key exactly as before.

### Data model

- **`byokKeys/{uid}`** (server-only: the rules deny every client read and write; the rules themselves `get()` it to see
  `status`): `v: 1`, `alg: 'aes-256-gcm'`, `iv` (12 random bytes per record, base64), `ct` (ciphertext), `tag` (GCM auth
  tag), `keyId` (random id of this key, so a late failure of a replaced key cannot mark the new one), `last4`,
  `addedAtMs`, `lastValidatedAtMs`, `status` (`valid` | `invalid`), `statusAtMs`, `problem` (`free_tier` | `billing` |
  `quota` | `denied` | null), `problemAtMs`. Associated data is `byok:v1:<uid>`: a record copied to another user's id does
  not decrypt. The plaintext key is stored nowhere else.
- **`byokAttempts/{uid}`** (server-only): `day`, `failures` (refused submissions today), and the submission rate-limit
  bucket. Kept separate so removing a key does not reset the failure count, and so a stranger never gets a `users` doc.
- `AssetDoc.problem` (pictures and themes): which key problem made it fail, for the scene's explanation.
- `getAccess` returns `via` (`allowlist` | `key` | `bypass`) and `key` (last 4, added / validated dates, status,
  problem). Settings reads these; the key itself never leaves the server.

### How the key is used (one choke point)

`functions/src/gemini/resolve.ts` is the only place a model provider is made. The owner's `GEMINI_API_KEY` is a
module-private secret there. Callables call `geminiForPlayer(player)` (the guard's answer); the picture and theme
triggers and the voice job call `geminiForOwner(adventureOwnerUid)`, which looks the owner up in Firebase Auth and
applies the same rule. The rule: **on the guest list → your key; else a valid stored key → their key; else refused.** A
unit test scans the source and fails if any other file reads `GEMINI_API_KEY`, calls `defineSecret` (except the BYOK
crypto module), builds a `RealGemini`, or reaches the mock directly. Every provider is wrapped: errors from a player's
key are classified (invalid / billing / free tier / quota / denied / network), recorded on the record, and turned into
a friendly error; the original error (which may echo the key) is dropped and its message redacted before anything logs
or stores it. Nothing ever retries on your key.

Call sites: setup (`createAdventure`), the story turn with its orchestrator, narrator, memory summaries and owed-cast
calls (`takeTurn` → `runStoryTurn`), crafting (`craftItems`), voice (`speakLine` → `synthesiseClip`), the storybook
(`getStorybook`), pictures and edits (`generateAsset` → `runAssetJob`), themes (`generateTheme` → `runThemeJob`), and the
key check itself (`setGeminiKey` → `checkPlayerKey`, a `models.list` call only).

### What players see

- **Key screen**: two sentences (what a key is; play is billed to their Google account, roughly $2.75–$3.60 per long
  adventure for the pictures plus a little for text, voices and themes), the password-type field (no autocomplete,
  spellcheck, autocorrect or capitalisation; password managers asked to ignore it; emptied on submit; never kept in
  React state or any storage), "Checking with Google…", the specific refusal, and a `<details>` titled **"How to create
  a key"**, closed by default. Plus Check again / Sign in with a different account / Sign out.
- **Settings > Your Gemini key** (only if they have one): "Your key ••••abcd, added 8 Dec 2026", Replace (inline form)
  and Remove (asks first). A listed player with a stored key is told the game's own key is used, not theirs.
- **After Remove**: the record is deleted; key access is never cached, so the very next call and the next Firestore
  read are refused, and the app shows the key screen. Their adventures stay stored; adding a key again brings them back.
- **Key refused mid-play** (deleted / restricted at Google): the key is marked invalid; the call answers `not_invited`
  with denial `key_invalid`, which already swaps the app to the key screen, now with "Google no longer accepts the key
  you added (••••abcd) … Your adventures are safe."
- **Billing / quota / permission problems**: a specific message ("…needs billing turned on…", "…reached a Google usage
  limit…") with a "Your Gemini key" link to Settings; the turn or daily action is refunded as for any failed call. Only a
  quota problem offers Retry.
- **Free-tier key**: the story plays (text and voices work on the free tier); pictures and themes fail with
  `problem: free_tier`. The scene says once per session "Your Gemini key is on Google's free tier, which can't draw
  pictures (or music)…" (later just "No pictures on your key's free tier."), with the link to Settings, where the same
  is explained. After one refusal, pictures and music are skipped for 30 minutes without asking Google (no wasted
  calls); a later success clears the note. The M10 scene gate already treats failed pictures as settled, so nothing waits.

### Threat notes

- The key travels once, in the `setGeminiKey` request body over HTTPS. It is never returned (responses carry last4),
  never logged (only the trouble class is logged), never put in an error, URL, asset/theme/clip document or file name.
  `functions/test/integration/byok.int.test.ts` submits recognisable fake keys, plays, triggers failures whose raw errors
  contain the key, and then greps every Firestore document, every Storage file name and its metadata, every captured
  console line and every callable response for the key, the key minus its last 4, and every 12-character window of it.
  The e2e spec repeats the Firestore grep against the emulator the browser used.
- Anyone with a Google account can now sign in and reach two callables. `setGeminiKey` is rate-limited (3 at once, then
  one per 20 s) and refuses after 10 failed keys per user per UTC day (network trouble does not count; after the cap
  Google is not even asked). It needs a verified Google sign-in. A user with neither a listed address nor a valid key can
  call only `getAccess`, `setGeminiKey`, `removeGeminiKey` and `ping`: none of them makes a paid model call (the key
  check is a free `models.list`). The guard test calls every other callable as such a stranger.
- Encryption protects the keys against a leaked Firestore export or a mis-set rule, not against someone who can run
  code as the functions' service account (it can read the secret too). Firestore's own encryption at rest still applies.
- A key player's own costs are bounded by the same daily caps as invited players (100 pictures, 300 turns, …) and by
  whatever spend cap they set at Google.
- Not built: App Check (unchanged from before; see the README). Auth abuse such as mass account creation costs you only
  Firestore reads and Cloud Run invocations.

### Decisions

- **Listed and with a key → your key** (the default from the plan). Their stored key is kept but unused; Settings says
  so. To make such players pay themselves, swap the first two checks in `geminiForPlayer` / `geminiForOwner`.
- **One server-only record** holds the ciphertext and the status; the rules read its `status` with `get()` instead of a
  separate client-visible marker. Settings gets the summary from `getAccess`.
- **Key access is not cached** (the guest list's 60 s cache stays), so removal and invalidation work on the next call.
- **Format check is loose** (20–200 characters of `A–Z a–z 0–9 . _ ~ + / = -`, no prefix rule): Google's new AI Studio
  "auth keys" (since 2026-05-28) are reported to start with `AQ.`, older keys with `AIza`, and no format is officially
  documented. The free list call is the real check.
- **Free tier** is a recorded problem, not a refusal: the player keeps playing in text. Media is skipped for 30 minutes
  after a free-tier refusal, then tried once again (billing may have been turned on).
- **Daily caps and rate limits are the same for key players.** They protect your Firebase bill and stop a runaway
  client spending the player's money. I would keep them; if key players ask for more, `DAILY_IMAGE_LIMIT` is the one
  that bites first (one long adventure ≈ 80 pictures of 100).
- **Legacy global media** (pre-M17 saves) is only ever read, never generated, for anyone; a key player can only have
  such a save if they were once on the list.

### Sources for the guide (read 2026-12-08)

The `ai.google.dev/gemini-api/docs/*` pages now redirect (301) to `aistudio.google.com/docs/*`.

- https://aistudio.google.com/docs/api-key — creating keys, projects ("Default Gemini Project", Import projects), key types
- https://aistudio.google.com/docs/billing — free vs paid, "Set up billing", Prepay ($5 minimum; HTTP 402 when spent), spend cap
- https://aistudio.google.com/docs/pricing — prices (text and TTS double on 2027-01-01; image and Lyria have no free tier)
- https://aistudio.google.com/docs/rate-limits — tiers (Tier 1 caps), limits per project
- https://aistudio.google.com/docs/terms — 18+, EEA/Switzerland/UK paid services only, free-tier data use (effective 2026-03-23)
- https://aistudio.google.com/docs/api-errors.md and https://aistudio.google.com/docs/troubleshooting — error codes
- https://docs.cloud.google.com/billing/docs/how-to/budgets — budget alerts (50/90/100 %; alerts do not cap)
- https://docs.cloud.google.com/billing/docs/how-to/budgets-spend-caps — spend-cap budgets (Gemini API supported)
- https://docs.cloud.google.com/docs/authentication/api-keys — deleting keys (restorable for 30 days)
- https://docs.cloud.google.com/billing/docs/how-to/modify-project — disabling billing
- https://docs.cloud.google.com/resource-manager/docs/delete-restore-projects — shutting a project down

Not documented anywhere official (so the guide words it carefully): whether `models.list` is free (it is a metadata call;
the docs only say failed calls and token counting are not billed), the exact `AQ.` key prefix (forum reports), and the
exact AI Studio clicks to delete a key (the guide uses the Cloud console Credentials page, which is documented). The
"limit: 0" free-tier error text is from forum threads and from this project's own live run on 2026-12-06.

### Deviations

- **Emulator fallback encryption key**: the Functions emulator uses a fixed, public, emulator-only key when
  `BYOK_ENCRYPTION_KEY` is unset (`.secret.local` is gitignored, so a fresh clone would otherwise not run); unit and
  integration tests set a fixed test value in their vitest configs. Deployed functions never use the fallback.
- **The cost sentence** says "roughly $2.75–$3.60 … for the pictures, plus a little for text, voices and music": the
  README's per-adventure figures cover pictures only, and Google doubles the text and TTS prices on 2027-01-01.
- **Removal does not delete the attempts counter** (`byokAttempts`), on purpose (otherwise remove/re-add would reset the
  failure cap). It holds no key material.
- The not-invited screen is kept for sign-ins that can't be matched safely (no email, unverified, not Google); they
  cannot add a key either (`setGeminiKey` needs a verified Google sign-in).

## M19 — Access requests and the admin page (2026-12-09, not deployed)

M18 let anyone with a Google account paste a key and play. Now only you decide who plays, and on whose key:

| Level | Who | Gemini key used | How |
|---|---|---|---|
| **Owner-funded** | your guest list (today: you and your two friends) | yours | `npm run allowlist -- add`, or "Plays on my key (I pay)" on the admin page |
| **Approved** | people you approve on the admin page | **only their own** | they ask on the request screen, you approve |
| **Everyone else** | any Google account | none | may send one access request, nothing more |

### What you must do at deploy, in order

1. Nothing about M18 changes: if `BYOK_ENCRYPTION_KEY` is not set yet, set it first (section "M18").
2. Make yourself admin (before or after the deploy; harmless to the old code, which ignores the field):
   ```sh
   gcloud auth application-default login
   npm run allowlist -- admin you@example.com --project dynamic-adventure
   npm run allowlist -- list --project dynamic-adventure    # shows "your key  [ADMIN]" next to you
   ```
3. `npm run build && npm test && npm run test:rules`, then `firebase deploy` (rules and functions must go together:
   the new rules' `player()` reads the new `funding` field, but an entry without it is owner-funded, so old entries work
   with both).
4. New callables needing the **public invoker** binding (if "Request access" or the admin page fails with an HTML 403):
   ```sh
   for s in requestaccess adminlistaccess admindeciderequest adminsetfunding adminrevokeaccess; do gcloud run services add-iam-policy-binding $s --region northamerica-northeast1 --member=allUsers --role=roles/run.invoker; done
   ```
   None of them mounts `GEMINI_API_KEY` or `BYOK_ENCRYPTION_KEY`. Nothing else is added or removed (`ping` is unchanged
   as a service; it is now guarded, see deviations).
5. **Move a friend from your key to their own**: open the app, user menu > **Admin**, find them under "People with
   access", press **"Plays on their own key"**. That is one field on their entry; nothing else changes. They see the key
   screen on their next call (within about a minute; their very next model call is already not on your key), add their
   key, and play on. Their adventures stay. (The plan's longer way also works: `npm run allowlist -- remove friend@…`,
   they press "Request access", you approve with their own key. That one also deletes any key they had stored.)
6. Smoke test: sign in with an account that is not on the list: "Ask to play" only; send a request; your Admin link
   shows a badge 1; approve with their own key; they press "Check again" and see the key screen; revoke them.

No data migration: every existing entry has no `funding` field and stays owner-funded; nothing is renamed or moved.

### Data model (and why)

- **`allowlist/{lower-cased email}`** stays the one source of truth for a person's access (the plan asked for one, and
  the live entries had to keep working untouched):
  - `funding`: absent or `'owner'` → owner-funded; `'own'` → approved, plays on their own key only; any other value
    admits nobody (fails closed).
  - `uid` (optional): written by every approval from the admin page. When present, only that Firebase account is
    admitted, so if an address ever belongs to a different account (address recycled, account deleted and recreated),
    the new account does not inherit the approval. Script and console entries have no `uid` and match the verified
    address alone (as before); that keeps your own entry working whatever happens to your account's uid.
  - `admin: true`: the admin page. Only the script writes it.
  - `name`, `approvedAtMs`, `approvedBy`, `addedAtMs`, `note`, `fundingChangedAtMs`, `fundingChangedBy`: for you.
  - Why one doc: the rules `player()` stays cheap (one `get` of the entry, plus `byokKeys/{uid}` only for own-key
    players: at most two reads), and switching funding is a single-field write: atomic by construction.
- **`accessRequests/{uid}`** (server-only): `uid`, `email`, `name`, `note`, `status` (`pending` | `approved` |
  `declined` | `revoked`), `createdAtMs`, `updatedAtMs`, `decidedAtMs`, `decidedBy`. One per account, so "one open request
  per account" is the document id.
- **`accessMeta/requests`** (server-only): `day`, `createdToday`, `pending`: the counters for the caps, updated in the
  same transaction as the request. The admin page's list re-counts and fixes `pending` if it drifted (e.g. a request
  deleted by hand).
- **`byokKeys/{uid}`** gains `email` (the address it was stored for), so revoking a script entry that has no `uid` can
  still find and delete the key.

### Every callable and trigger, and who can reach it

"Stranger" = signed in with Google but no entry (or an entry bound to another uid). "Approved, no key" = `funding: 'own'`
without a valid stored key.

| Function | Guard | Stranger | Approved, no key | Approved + key | Owner-funded | Admin |
|---|---|---|---|---|---|---|
| `getAccess` | open (signed in) | yes (reads only) | yes | yes | yes | yes (+ pending count) |
| `requestAccess` | open (verified Google) | yes (capped) | answers "admitted" | answers "admitted" | answers "admitted" | answers "admitted" |
| `setGeminiKey`, `removeGeminiKey` | `requireMember` | **no** | yes | yes | yes | yes |
| `ping`, `createAdventure`, `renameAdventure`, `deleteAdventure`, `takeTurn`, `playerAction`, `ensureOrientation`, `retryAsset`, `craftItems`, `speakLine`, `updateSettings`, `getAllowances`, `getStorybook` | `requirePlayer` | **no** | **no** (`key_needed`) | yes (their key) | yes (your key) | as their own level |
| `adminListAccess`, `adminDecideRequest`, `adminSetFunding`, `adminRevokeAccess` | `requireAdmin` (fresh read every call) | **no** | **no** | **no** | **no** | yes |
| `generateAsset`, `generateTheme` (triggers) | none needed (docs only written by guarded callables); pay via `geminiForOwner` | — | refused (no key) | their key | your key | — |

An admin is just an entry with `admin: true`; `npm run allowlist -- admin` makes it owner-funded if it did not exist.

### How it was proven that a stranger reaches nothing costly

- `functions/src/callables/guard.test.ts` (unit): every exported callable except the two open ones refuses a stranger
  after exactly one entry lookup and **no** key lookup; the list of open / member / admin callables is pinned, so a new
  export lands in "player" unless someone changes the test.
- `functions/test/integration/allowlist.int.test.ts` (emulator, enforcement on): walks **every** callable in `CALLABLES`
  (asserting the guarded count is `CALLABLES − 2`) with *valid* input as a stranger: each is refused, the whole Firestore
  emulator is unchanged afterwards, and the mock records **zero** model calls of every kind (text, image, TTS, music,
  model list). Also: a stranger holding a valid key record (copied in by hand) is still refused, and an approved user
  without a key reaches only the two key callables.
- `e2e/access.spec.ts`: a stranger in a real browser calls only `getAccess`, opens no Firestore listener, gets no
  `users/{uid}` doc. `e2e/admin.spec.ts`: a non-admin on `#/admin` gets the saves screen and no admin call is made.
- Rules tests: a stranger, an own-key user without a key, and an entry bound to another uid cannot read; nobody can
  read or write `accessRequests` / `accessMeta`.

### Caps (`functions/src/config/limits.ts`)

- `DAILY_ACCESS_REQUESTS` = 20 new requests per UTC day, for everyone together.
- `MAX_PENDING_ACCESS_REQUESTS` = 50 waiting at once.
- `ACCESS_REQUEST_COOLOFF_MS` = 7 days before asking again after a decline or a revoke.
- Note: at most 300 characters after cleaning (control and invisible characters removed, line breaks kept, spaces
  collapsed); the server refuses input over 2000 characters. Name: 80 characters.
- `ADMIN_LIST_MAX_REQUESTS` = 100 (oldest first), `ADMIN_LIST_MAX_PEOPLE` = 200; the page says when it is cut.
- When the caps are hit, the requester sees "Lots of people are asking to play right now. Try again later."

### How the effects work

- **Cache**: a warm instance caches a positive entry for 60 s (as before) for *admission* only. A cached copy is never
  used to refuse: it is re-read first. `getAccess` always reads fresh.
- **Who pays** is decided by a fresh read of the entry for every model call (`fundingNow` in `resolve.ts`), so a funding
  switch takes effect on the very next model call, in both directions. A call already in flight keeps the provider it
  started with: switching someone *to* their own key never bills you for a request already sent on theirs, and the
  reverse (their in-flight call on your key) can finish on yours. Proven in `byok.int.test.ts` "M19: switching who
  pays": own → owner in the middle of a turn (that turn stays on their key), the next turn and pictures on yours, then
  back to own; and owner → own with no key stored gives `key_needed` and no model call at all.
- **Revoke**: one transaction deletes the entry, every key stored for that uid or address, and marks their request
  `revoked`. Client reads stop at once (rules); callables within 60 s on a warm instance; model calls at once (the
  fresh funding read finds no entry). Their adventures stay.
- **Approve**: writes the entry (`funding`, `uid`, `name`, dates, who). If they already have an entry (e.g. you added
  them with the script meanwhile) it answers "already a member" and changes nothing; an entry bound to another account is
  refused.
- **Protections**: the page cannot change or revoke your own entry or any admin's (the callables refuse too); un-admin
  takes effect on the next admin call (never cached).

### Decisions

- **Script entries are not uid-bound**, page approvals are. Binding script entries would need the uid at the time you
  add someone (who may never have signed in), and would lock you out if your account were recreated.
- **Approve defaults to their own key**; "Approve on my key" asks first and names the cost (up to about $5 a day per
  person at the daily caps, roughly $3 per long adventure).
- **Background pictures and themes are paid by whoever funds the person when the picture is drawn**, not when the turn
  that asked for it was taken. Usually the same; after a switch, at most the few pictures of one turn fall on the new
  side.
- **The admin page shows today's use** (turns, pictures, voice lines, themes) from the existing `users/{uid}` counters:
  free to read. "Own key: Yes" means a *valid* stored key.
- **Revoke and decline share the 7-day cool-off.** Revoked people see "The owner has removed your access. Your
  adventures are kept…".
- **The script's `remove` now also deletes any stored key**, as revoke does.

### Deviations

- **`ping` is now guarded** (`requirePlayer`): the plan says an unapproved user may call only `getAccess` and
  `requestAccess`. It was an open health check that did no work; the client never calls it during play.
- **The allowlist self-`get` rule is kept** (a signed-in user may read their own entry); `player()` needs it and it
  reveals only their own funding/admin flag.
- **Moving a friend to own-key** is one switch on the admin page instead of "remove from allowlist, approve" (which
  still works). The plan described the long way; the switch is the same state change without the round trip.
- **No per-user daily cap override** (the plan called it optional): the caps are global constants and an override
  would touch every quota path. If you want it later, the entry is the place for it.
- **`requestAccess` and `getAccess` have no rate limit**: each costs a couple of Firestore reads; the request caps bound
  writes. App Check (not built) would be the next step if strangers ever hammered them.
- **Emulator bypass** (local play without enforcement) still admits everyone to the player callables, but never to the
  admin callables: run `npm run allowlist -- admin` against the emulator to see the page locally.

## M20 — Fixes and scene polish (2026-12-09, not deployed)

Eight playtest fixes. Nothing to do at deploy beyond the usual `firebase deploy`: no new secrets, indexes or rules.
Old saves load unchanged (no new stored fields; old rooms' character positions are read as the new ones).

### What changed, in plain words

1. **No more "A turn is being played in another window".** That message (and its spinner) is gone everywhere. It was
   almost always your *own* turn: the server answers a moment before the saved game reaches the screen, and in that
   moment the screen still saw the turn as "in progress". Now the normal "Thinking…" line stays until the saved turn
   is on screen. If a second window really is playing at the same moment, the turn you send is refused with a short
   orange note ("Your previous action is still being played. Wait a moment."); your text stays in the box.
2. **Enemy defence is shown** beside its health: a small shield with a number on the fight panel's target cards, the
   health plate over an enemy's head, the name plate under a hostile character, and a hostile character's card. The
   number is what an attack roll must reach (10 + armour + agility), the same number the dice log shows. Screen
   readers hear "defence 12".
3. **"Ways out" marks places you have been**: a small footprints icon (screen readers: "visited") beside a way out that
   leads to a room you have already stood in.
4. **Phone transcript: "Scene" button at the bottom**, left of the text box (thumb reach). The chevron at the top right
   is gone; pulling the top bar down still closes the transcript. The button still pulses when the scene changed.
5. **Character and item pictures are asked to show the subject alone**: no background objects, scenery, ground, floor,
   terrain, platform, pedestal or shadow under it. This is in the one place picture prompts are written
   (`functions/src/images/prompts.ts`) and covers new characters, item icons and edits of a character's look.
   Pictures already drawn keep their look (their ids did not change); new ones use the new wording.
6. **Characters stand on the ground.** On a phone their feet are now about 86% of the way down the picture (they were
   at half-way), so they stand in the lower part of the scene with their heads a little below the middle. Desktop was
   already near the bottom and is unchanged. Rooms of adventures already under way move their characters too.
   New portrait backgrounds are asked for open ground near the bottom (not "around 40–50% down").
   *Why they were too high:* the phone positions were made for the old phone screen, where the story covered the lower
   half of the picture, so characters had to stand at half height. Since the phone layout change (M16) the picture fills
   the whole phone, but the positions stayed, and the bigger sprites of M10 grew upwards from those same feet. A
   character drawn with a patch of floor or a shadow under it (point 5) stood even higher, because that patch is part of
   the cut-out picture.
   On a tablet held upright (story panel over the lower part of the picture) characters stand just above the panel and
   are shrunk a little if needed so their heads stay under the header.
7. **Dying: you wake in the room you came from**, not where you fell. If there is no such room (you fell in the first
   room) you wake where you are. A new rule in the game code: whenever you enter or wake in a room with a hostile
   living character, the fight starts at once. So walking back to the enemy restarts the fight, and waking next to one
   never leaves it standing idle (when you wake next to it, you move first). Enemies heal as before. Losing the quest
   ("time turns back") follows exactly the same flow.
8. **The item that could not be picked up.** Reproduced and fixed. See "Item bug: what it was" below.

### Item bug: what it was

Reproduced in a test of the game screen: tap an item on the ground; the server picks it up and answers at once, but the
saved game (hotbar and room) reaches the screen a moment later through the live connection. In that moment the screen
let you tap again on the old picture of the room, where the item was still lying, and the second tap was refused: "the
item is not on the ground here". On a slow phone connection that moment is long enough to look like "nothing happened,
then an error". The fix: a step now counts as finished only when its saved result is on the screen (or after 10 seconds
at most), so the item is in your hotbar and gone from the ground before you can tap again.

The game rules were also made stricter, so a pick-up is always all-or-nothing, whichever way it happens (the button or
the storyteller):
- With a full hotbar the item stays on the ground with the reason "your hands are full: all 8 hotbar slots are taken
  (drop or use something first)". Before, the storyteller's path could take the item and drop it again.
- Tapping an item already in your hotbar answers "you are already carrying that".
- An item whose id clashed with one already in the hotbar gets a new id instead of being half-added.
- A picture hotspot for an item stops offering "Take" once the item is gone, and the storyteller is told it is taken.

I cannot prove that your playtest hit the screen race rather than one of the rule cases; all of them are fixed.

### Decisions

- Waking next to an enemy: you get the first move, and it does not count as a new encounter for the fight budget.
  Walking into a room with an enemy does count, like any other fight.
- After waking, "where you came from" is cleared, so dying again right away wakes you in the same room.
- A character who must survive for the quest (and is revived when the quest is lost) keeps their mood; if they were
  hostile, walking back to them starts the fight again, as the rule says.
- The visited mark uses the first-visit record (M13) plus where you are, came from and last woke, so older saves
  without that record still mark the way back.

### What to check on the live site

- Phone: characters' feet on the drawn ground with the new pictures (old backgrounds drew ground around half-way, so
  in rooms made before this change characters may stand below the drawn horizon); bubbles above their heads.
- A new character's picture: no ground patch or shadow under the feet.
- Desktop and an upright tablet: characters fully visible above the story panel.
- Die in a second room: you wake in the room before it; walk back: the fight starts at once.
- Two windows on the same adventure, send in both: the second shows the orange note, no spinner.

## M21 — Trading without the model, and a self-tidying hotbar (2026-12-09, not deployed)

### What you must do at deploy

- `firebase deploy` as usual. No new secrets, indexes, collections or rules.
- **New callable: `tradeItem`** (player-guarded like `playerAction`; mounts no secret). If trading fails on the live
  site with an HTML 403, give its Cloud Run service the public invoker binding, as for the M19 callables:
  `gcloud run services add-iam-policy-binding tradeitem --region northamerica-northeast1 --member=allUsers --role=roles/run.invoker`.
  Add `tradeItem` to the `requirePlayer` row of the access table above. No callable was removed.
- An app tab opened before the deploy keeps the old Move button until it is reloaded; tapping it still works (the server
  still accepts the swap), and the server then closes the gap.

### What changed for the player

1. **Trade panel.** A trader (a peaceful merchant) has a **Trade** button on their card in the scene, and a **Trade**
   chip with their name in the story sheet (on a phone: in the transcript). The panel lists the trader's wares with what
   each costs, your items with what the trader pays, and your gold. A row you cannot trade now is greyed out and says
   why: "Not enough gold: Lamp Oil costs 6 and you have 1", "your hands are full…", "Old Map is needed for the quest
   …; it cannot be sold", "Tamsin would pay nothing for Pebble", "Tamsin cannot carry any more". In a fight, or with a
   trader who turned hostile, the whole panel says so. Each buy or sell is one tap, decided by the game code alone:
   no storyteller call, **no story turn used**, the turn number does not move. It writes a short line to the story
   ("You buy Lamp Oil from Pedlar Quill for 6 gold.") and the usual gold and item notices appear. Sold things join the
   trader's stock (you can buy them back, at the buy price). Traders' stock is finite.
2. **The storyteller no longer sells or buys.** If you type "I buy the sword", that is an ordinary story turn (it uses
   one turn): the trader answers in character and points at the wares ("Have a look at what I have laid out…"); no gold
   or goods move. The game refuses any attempt by the storyteller to hand over a trader's wares or to take payment.
   Gifts, loot from defeated enemies and quest rewards work as before.
3. **No Move on the hotbar, and no gaps.** Whenever an item leaves the hotbar (used up, dropped, sold, given, combined,
   or a swap onto an empty slot) the items to its right move left. Old saves with gaps are tidied the moment they load.
   With a mouse you can still drag an item onto another item to swap the two.

### Prices (`shared/src/game/balance.ts`, `TRADE`)

Trust runs from −100 to 100; percentages are rounded to the nearest 5.
- **Buy price** = value × buy% (rounded, at least 1 gold). Buy% = 100 − trust/2: 150% at −100, 100% at 0, 50% at +100.
- **Sell price** = value × sell% (rounded down; 0 means the trader will not buy it). Sell% = 30 + trust/10: 20% at
  −100, 30% at 0, 40% at +100.
- No money loop: the most a trader ever pays (40%) is less than the least anything ever costs (50%); a unit test checks
  every value and trust pair. Trading does not change trust.
- The trader card's ware prices and the storyteller's context use the same buy price.

### Decisions and deviations

- A separate `tradeItem` callable (not a new kind of `playerAction`): `playerAction` refuses buy and sell. Both share one
  transaction helper. Its own rate limit `trade` (12 at once, one more every 0.5 s).
- A bought item without an icon still queues its icon picture, as for any item received. That is a picture job, not a
  storyteller call.
- Drag-and-drop swap is kept, so the `swap_slots` action stays (the brief said to remove the move API only if nothing
  else used it). Dropping onto an empty slot is no longer offered.
- The storyteller's old `price` (on `give_item`) and `payment` (on `take_item`) fields are gone from its tool list; if a
  model still sends one above 0, the whole call is refused with "buying and selling … happens in the game's trade
  panel". `give_item` of a peaceful trader's ware and `take_item` to a peaceful trader are refused too (a quest delivery
  to that trader is still allowed).
- Selling for 0 gold is refused rather than allowed as a giveaway.
- No extra client hint after a typed "buy": the in-character answer is the nudge, and the Trade button is on screen.

### What to check on the live site

- Ask the storyteller for a trader, then buy and sell on a phone from the scene card and from the transcript chip.
- Type "I buy …" to a trader: the real model should answer in character without narrating a sale (the prompt says so,
  and the game refuses the moves either way; only MockGemini was used here).
- A save from before this change with gaps in its hotbar: it should open with the items moved left.

## M22 — Wearable equipment (2026-12-09, not deployed)

### What you must do at deploy

- `firebase deploy` as usual. No new callable, secret, index, collection or rule: putting things on and taking them off
  are two new kinds of the existing `playerAction` (`equip`, `unequip`), so the access table and the Cloud Run invoker
  bindings are unchanged.
- An app tab opened before the deploy has no Equip button and no figure until it is reloaded. Old saves load with
  nothing worn.

### What changed for the player

1. **Clothing, armour and accessories.** Three new item kinds (armour, clothing, accessory). Each is worn on exactly one
   body part: head, chest, hands, fingers, legs or feet. Each gives small bonuses while worn: armour, might, agility,
   wits or max health. The storyteller, a trader's stock and crafting can all make them. If the model gives no body part,
   the game picks one from the name (for example "Boots of the Ranger" goes on the feet, "Ring Mail" on the chest, a
   ring on the fingers), and otherwise from the kind (armour and clothing: chest; accessory: fingers).
2. **Equip from the hotbar.** Select a wearable in the hotbar. It shows where it is worn and what it gives
   ("Worn: head · Armour +1"), and an **Equip** button. If something is already worn there, the panel says it will
   replace it, and the old item goes back to the hotbar in the same step. Equipping is decided by the game alone: no
   storyteller call, **no story turn used**. It writes a short line to the story ("Put on Leather Cap"), and a notice
   shows what changed ("+1 armour: put on Leather Cap").
3. **The You page.** Your character sheet now shows a faded figure with the six body slots on it. Tap a slot to see what
   is worn there and its stats, and **Remove** it back to the hotbar. Remove is greyed out with the reason when the
   hotbar is full ("your hands are full: …"). Every number shows what worn things add, e.g. "Armour 1 (+1)", and the
   health bar at the top uses the higher maximum. The slots work with the keyboard (Tab, then Enter) and have
   screen-reader names ("Head: Leather Cap", "Feet: nothing worn").
4. **The storyteller sees what you wear** (a "Worn" list in its context, and your numbers with the bonuses). It cannot
   dress or undress you, and it cannot take, break, use or move what you wear. To sell or drop a worn item, take it off
   first.
5. Trying it in the demo storyteller (emulators): type "wardrobe" or "clothes" to get a Leather Cap, a Felt Hat and a
   Copper Ring. The demo trader also sells Padded Gloves, and the lurker drops a Shadow Hood.

### Bonus budgets (`shared/src/game/balance.ts`)

Per item, clamped in code like every other item number (`ActBudget.wear`). Points: 1 per point of armour, might,
agility or wits; max health counts half (2 max health = 1 point).

| Act | Armour | Might / agility / wits (each) | Max health | Points per item |
|-----|--------|-------------------------------|------------|-----------------|
| 1   | 1      | 1                             | 2          | 2               |
| 2   | 2      | 1                             | 4          | 3               |
| 3   | 2      | 2                             | 6          | 4               |

If an item asks for more points than allowed, max health gives way first, then wits, agility and might; armour goes last.
On top of this, everything worn together is capped (`WORN_MAX`): armour +3, might/agility/wits +2 each, max health
+8. This cap does not change with the act, so a new act never moves your numbers by itself.

### Decisions and deviations

- **Equip/Remove are `playerAction` kinds, not a new callable.** No allowlist or invoker change.
- **Equipping in a fight is allowed and free**: it does not use your combat turn. In practice the Equip button shows
  outside fights, because the hotbar's item panel already gives way to the fight controls. Remove on the You page works
  in a fight.
- **Health.** Putting on a max-health item raises the maximum, not your current health (no free healing by swapping
  rings). Taking it off lowers the maximum and caps your health at it; both are announced. Healing, the "You fell"
  restore and growth all count the worn maximum. Growth caps (M12) still count only your own numbers.
- **Worn armour adds to the best armour you carry in the hotbar** (carried armour from older items still counts, as
  before).
- **An item tagged "armor" that the model called a tool or misc item becomes worn armour.** It gets a slot, and its armour
  counts only while worn. It is recorded as a clamp. Items saved before M22 are not changed: they keep their carried
  armour and cannot be worn.
- Worn items are never single-use.
- The storyteller's tool schemas stay flat (one `slot` enum and four number fields on the item proposal; no unions).

### What to check on the live site

- Ask the real storyteller for armour or clothing, and a trader for something to wear. Check each gets a sensible slot
  and small bonuses (only MockGemini was used here).
- Ask the storyteller to steal your hat: the real model should narrate around it. The game refuses the take either way.
- The You page figure on a real phone, and with a screen reader.
