# Playtest round 3 — M16 to M19

Source: owner's message of 2026-12-09. Same branch as round 2 (`feature/playtest-round-2`);
commit per milestone; **push the branch when all four are done; no merge to master, no deploy**.
**Never call the real Gemini/Lyria APIs** (owner's standing rule) — MockGemini and emulators only.
Standing principles as before: model proposes / code decides; in-fiction text; nothing half-loaded
(M10/M14 scene gate); old saves load. Done when build, lint, `npm test`, `test:rules`,
`test:integration` and `test:e2e` pass with new tests, notes are appended to
`.planning/NOTES-FOR-USER.md`, and a handoff is appended below.

Another Claude session on this machine runs a *different* project's Firebase emulators and
Playwright from time to time. If an emulator port is busy, wait and retry; never kill a process
you did not start.

---

## M16 — Phone layout (the owner's top priority)

Applies when the screen is obviously a phone (define one predicate in one place, e.g. narrow
viewport ≤ ~640 px wide, or a short landscape viewport with a coarse pointer; tablets and desktop
keep the current layout). On a phone:

1. **Scene screen**: the scene fills the screen — background, sprites, speech bubbles (with their
   Reply button) and nothing else of the HUD — plus **one button at the bottom** that pulls up the
   transcript. Toasts/notices and the death / loading / veil states still show over it.
2. **Transcript overlay**: a **full-screen** chat with the storyteller that slides up from the
   bottom with a **fast** animation (≈150–200 ms; instant under reduced motion) and slides back
   down on close (button, swipe-down if cheap, browser Back / Escape). It holds *everything else*:
   story log, text input, hotbar, what is on the floor, ways out, health / gold / lives, Journal,
   You, combat controls, sound menu, saves link. Opening it must not re-mount or reload the scene
   underneath; scroll position and a half-typed input survive close/open.
3. **Tap the scene to look**: tapping anywhere on the scene (not on a bubble/Reply or the bottom
   button) turns on the highlights of everything that can be interacted with (what the Look button
   does today — hotspots, items on the floor, ways out, characters as applicable). Tapping a
   highlight opens the transcript and **inserts that action's text into the input** (does not
   send it — the player may edit; if sent unedited it still counts as that hotspot's action so
   M10's "used hotspot" marking keeps working). Tapping anywhere else on the scene turns the
   highlights off. There is no separate Look button on the phone.
4. **Reply**: pressing Reply on a character's bubble opens the transcript with the reply target
   set and the input focused.
5. Decide and document what happens after a turn is sent from the transcript: default — stay in
   the transcript (it is the chat) and mark the close/"back to scene" control with a small cue
   when the scene has changed (new room, someone arrived, a fight started), so the player knows to
   look. Combat on a phone: enemy on the scene, controls in the transcript.
6. Handle the on-screen keyboard (visual viewport: the input stays visible above the keyboard,
   the log stays scrollable), safe-area insets (notch, home bar), `100dvh`, no body scroll bleed,
   and both phone orientations. Focus management and screen-reader semantics as for the other
   sheets (dialog role, focus trap, focus return).
7. Tablet/desktop layout unchanged. All existing behaviour reachable on the phone.

## M17 — Per-adventure media, art styles, no preset characters

### A. Generated media belongs to one adventure (owner's instruction, 2026-12-09)
"The cache does not need to be shared. It should be for one user for one adventure and all be
deleted when the adventure is deleted by the user. That sharing is useless, all adventures are
very unique."

- Everything generated for an adventure — pictures (backgrounds, sprites, icons, scar/look edits),
  voice clips, character themes, and the crafting-recipe cache — is stored **under that
  adventure** (Firestore subcollections; Storage under a path that carries the owner's uid and
  the adventure id) and **nowhere global**. Remove the global `assets/`, `ttsClips`, `themes/`
  and `recipes` collections from the write path.
- Dedupe still applies **within** an adventure (the same prompt twice in one adventure is drawn
  once; edit chains keep their parent links).
- **Deleting an adventure deletes all of it**: every Firestore doc and every Storage object,
  reliably (paged/recursive, idempotent, safe to retry, also the storybook). Test that nothing is
  left behind, in Firestore and in the Storage emulator.
- **Privacy tightens**: Storage and Firestore rules allow reading an adventure's media only to
  its owner (path-based on uid, with rules tests) — today any signed-in allowed player can read
  any asset.
- The background triggers move to the new paths (the engine's fixed-prompt foes and trader are
  removed in part C). Update the cost notes: no cross-adventure cache
  hits any more.
- **Existing live data**: adventures created before this still point at the global collections.
  Choose the simplest safe path and document it — preferred: old saves keep *reading* their
  legacy global media (read-only fallback, nothing new written there), and a documented admin
  script deletes legacy global media that no remaining adventure references; deleting an old
  adventure must not delete global media another old adventure still uses. No destructive
  migration runs automatically.

### B. Art style on the new-adventure screen
A dropdown of art styles (about 8–12, described by technique and look — e.g. painterly fantasy
oil, ink and watercolour, pixel art, comic-book line art, gouache storybook, low-poly, charcoal
noir, cel-shaded anime-inspired, woodcut; **no living artists or studio/brand names**). The
**default is unspecified** (owner's instruction): a first option such as "Default" that sends no
style at all, so picture prompts are byte-for-byte what they are today (and existing cached
assets keep hitting). Only an explicit choice changes the prompts. Chosen id is validated server-side against the shared
list, stored on the adventure, and used for every picture of that adventure (media is per adventure after part A). Old saves keep their style.

### C. No preset enemies or traders (owner's instruction, 2026-12-09)
"Remove the preset enemies, make the storyteller always create them."

- Delete `ENGINE_FOES` and the engine's fixed-foe staging (M13, `shared/src/game/debts.ts`,
  `stageEncounter`). Every enemy is written by the storyteller for this story.
- Keep the guarantee that owed fights happen, without stock characters: when a fight is overdue,
  the pipeline makes a **dedicated storyteller call whose only job is to create that enemy**
  (forced/structured output: name, description, sprite prompt, stats proposal, why they attack —
  given the room, the story so far and the owed encounter kind), validated and clamped to the act
  budgets exactly like any spawned character, after which the engine starts the fight as before.
  If that call fails or is unusable (one retry), nothing is staged and the fight stays owed for
  the next turn — never a stock enemy, and never a stranded player. The M13 safeguards stay (not
  while badly hurt, on the last life, late in the story, or against a quest-needed character).
- MockGemini / the demo storyteller answer the enemy-creation call so tests still see fights.
- **Traders the same way** (owner confirmed): delete the engine's stock trader (the per-preset
  "pedlar" templates). When the owed trader is overdue, a dedicated storyteller call creates a
  merchant who fits this story and room (name, description, sprite prompt, wares with list
  prices), validated and with stock clamped to the act budgets; if the call is unusable the
  trader stays owed for the next turn. Player-visible text must not use the word "pedlar" unless
  the storyteller chose it.

---

## M18 — Bring your own Gemini key
Someone **not** on the allowlist, instead of the dead-end "not on the guest list" screen, can
paste their own Gemini API key and play, with **only their key ever used for their play**. The
owner accepts that Firebase costs (functions, database, storage) stay on the owner's bill.

- **Access**: `requirePlayer` admits a user who is on the allowlist **or** has a stored, valid
  key. Allowlisted users keep using the owner's key and may not need the screen at all.
- **The key is a third party's credential — treat it as a secret**:
  - sent once over the callable (HTTPS), validated server-side with a free metadata call (e.g.
    list models) — mocked in tests, never a generation call;
  - stored only server-side in a collection no client can read or write (rules + rules tests),
    encrypted at application level (AES-256-GCM, random IV, key from a new Functions secret, e.g.
    `BYOK_ENCRYPTION_KEY`; document the one-time `firebase functions:secrets:set` step);
  - never logged, never returned to the client, never put in an error message, URL or asset doc;
    the client is only ever told "you have a key ending in ••••abcd" (last 4) and when it was
    added; the user can replace or remove it at any time (settings), and removal deletes it;
  - cleared from the input and from client memory after submit; input is a password-type field
    with no autocomplete; nothing in localStorage.
- **Routing**: every model call made on behalf of a bring-your-own-key user uses their key and
  **never falls back to the owner's key** — text, narration, setup, crafting, recap/storybook,
  voice, and the background triggers (pictures, themes), which have no caller: record who
  the key is decided by the **adventure's owner** (media is per adventure since M17, so there is
  no shared asset whose payer is ambiguous). Legacy global media from before M17 is never
  generated for key-users.
  Add a test that fails if any model call for a key-user is made with the owner's key.
- **Failures**: an invalid, revoked, unbilled or quota-exhausted key gives a friendly, specific
  message with a link back to the key screen — not a generic error, and not a retry on the
  owner's key. Free-tier keys cannot make pictures or music (see the "Free-tier key" notes from
  the first live run): detect that case and say so plainly.
- **Limits**: per-player daily caps and rate limits still apply to key-users (they protect the
  owner's Firebase bill); note in the handoff whether any should differ.
- **The screen**: explains in two sentences what a key is and that play is billed to their own
  Google account; the key field; and a collapsible section, **collapsed by default, titled
  "How to create a key"**, with a detailed, accurate, step-by-step guide to creating a Gemini API
  key in Google AI Studio and enabling billing on it (write it from the *current* official docs —
  read them, do not rely on memory; include what it costs roughly per adventure from our notes,
  how to set a budget alert, and how to delete the key afterwards).
- Privacy/abuse: this opens sign-up to anyone with a Google account. Keep App-Check-less abuse in
  mind: rate-limit key submissions, cap attempts, and make sure a user with no key and no
  allowlist entry can call nothing that costs money.

---

## M19 — Access requests and the admin page (owner's decision, 2026-12-09)

"What can we do to ensure a random person can't use my firebase API and budget with their own api
key? I don't want even my friends using my google api key since it's expensive." → chosen: an
in-app admin page (no email).

Three levels, the owner being the only gate:

| Level | Who | Gemini key used | How |
|---|---|---|---|
| **Owner-funded** | the allowlist (after deploy: only the owner) | the owner's | `npm run allowlist` as today |
| **Approved** | people the admin approves | **their own, always** | request → admin approves |
| **Everyone else** | any Google account | none | may send one access request, nothing more |

- M18 let *anyone* without an allowlist entry paste a key. Change it: pasting a key, and every
  other callable, requires **approved** (or owner-funded). An unapproved signed-in user can call
  only `getAccess` and `requestAccess`.
- **Request**: the not-approved screen shows who they are signed in as, an optional short note
  (length-capped, treated as untrusted text, rendered as plain text), and a "Request access"
  button; then "Request sent — you'll get in once it's approved" (state survives reload; shows
  declined if declined). One open request per account; re-request after a decline only after a
  cool-off; a global daily cap on new requests and a cap on stored pending requests (constants
  in `limits.ts`) so the list cannot be flooded. Stored server-side only: uid, email, display
  name, note, timestamps, status.
- **Admin**: a flag on the admin's allowlist entry (e.g. `admin: true`), set only by script
  (`npm run allowlist -- admin <email>`), never from the client; checked server-side on every
  admin callable; rules deny clients all access to requests/approvals (rules tests).
- **Admin page** (route visible only to the admin; link in the user menu with a badge counting
  pending requests): pending requests with Approve / Decline; approved users with whether they
  have added a key (yes/no only — never key details), when approved, today's usage counters if
  cheap, and Revoke; owner-funded users listed read-only. Approve/Decline/Revoke are callables
  with confirmation on destructive ones; revoke takes effect within the access cache window and
  locks the user out (their stored key is deleted on revoke; their adventures stay).
- **Letting a friend play on the owner's key** (owner's follow-up): on the admin page each
  approved user has a clear switch — "Plays on their own key" / "Plays on my key (I pay)" — that
  the admin can flip either way at any time, with a confirmation naming the cost consequence
  when switching *to* the owner's key. It is the same owner-funded state as the allowlist
  (implement as one source of truth; the `npm run allowlist` script keeps working and shows up
  on the page). Approving a request offers both choices, defaulting to own key. Switching a user
  to the owner's key takes effect within the access cache window and leaves their stored key
  untouched but unused; switching back resumes their own key (or asks for one). An optional
  per-user daily cap override for owner-funded friends is welcome if cheap.
- Someone on the allowlist is owner-funded even if also approved (the allowlist wins); everyone
  else approved uses only their own key. The admin page shows which is which so the owner can
  see who is spending their money. Document how to move someone from owner-funded to approved (remove from
  allowlist, approve) — the deploy will do this for the two existing friends.
- Firestore rules `player()` must admit approved users with a key (as M18) and nobody else new.
- Tests: unapproved user reaches nothing that costs money (enumerate every callable); request
  caps; approve → can add key → can play on own key; revoke → locked out and key deleted; admin
  callables refuse non-admins; e2e for request, approve, revoke at phone and desktop sizes.

---

## Handoffs
(each implementer appends: what was built, decisions, deviations, exact test counts)

### M16 handoff (2026-12-09)

**Built.** Phones get their own layout; tablets and desktops are untouched (same DOM path, the `wide:` variant is
switched off only under `[data-layout="phone"]`).
- **Predicate** — `src/lib/phoneLayout.ts`: `isPhoneViewport({width, height, screenShort, coarse})` is true when the
  window is narrower than 640 px, or when it is landscape with a coarse pointer and a screen short side ≤ 500 px.
  `usePhoneLayout()` (useSyncExternalStore on resize, orientationchange and the pointer media query) is the only reader.
- **Scene screen** — the scene is `absolute inset-0` under a zero-height safe-area spacer; `PhoneSceneBar`
  (`src/components/game/PhoneTranscript.tsx`) adds the Story button (unread dot, spinner while a turn is told) and a
  one-time "tap the picture" hint. Speech bubbles, Reply, toasts, veil/loading/death stay on the scene.
- **Transcript** — the existing story `<section>` becomes a fixed full-screen `role="dialog" aria-modal` on a phone:
  translated off-screen (and `inert`, `invisible`) when closed, slid up with `translate` 180 ms / down 160 ms (no
  transition under reduced motion). Its top bar (`TranscriptTopBar`) holds the old header (saves link, title, status,
  sound menu) and the back-to-scene chevron; pull-down > 60 px closes it. `useTranscript` (`src/hooks/useTranscript.ts`)
  keeps the open state in a same-URL history entry (`history.state.fyoaTranscript`), so Back/Escape close it; it uses
  `flushSync` so focusing the input stays inside the tap (iOS keyboard). `useKeyboardViewport` sizes it to the visual
  viewport while the keyboard is up. Focus trap via `useFocusTrap`; focus returns to the Story button. Escape is left to
  inner popups first (`defaultPrevented`, other `aria-modal` dialogs, open `aria-expanded` menus); `TurnInput` and
  `Hotbar` now `preventDefault()` when their Escape clears a chip or selection.
- **Look by tapping** — a tap on empty scene toggles `lookMode` (hotspots incl. ways out, plus a dashed outline on
  tappable characters via `Scene highlightCharacters`); bubbles, chips, buttons, dialogs never toggle
  (`SCENE_CONTROLS` selector; a tap that closed the character card does not toggle either). Sprites take taps only while
  highlighted (or in a fight). Disabled while the scene is veiled.
- **Insert, don't send** — `insertTap(words, via)` puts `hotspotActionText` / `itemUseText` / `examineCharacterText`
  in the input, stores a `TapDraft` (`src/lib/draft.ts`) and opens the transcript. On send, `draftVia` returns the
  draft's `via` only if the trimmed text is unchanged (and, for a use, the same item is still selected), so the server
  still marks the hotspot used (M10); any edit drops the draft (`keepDraft`). The optimistic hotspot hide moved into
  `submitTurn`, so it happens on send.
- **Reply/Talk** — opens the transcript with the addressee set and the input focused.
- **Point 5 (after a turn)** — stay in the transcript. `src/lib/sceneCue.ts` compares a scene signature (room, sorted
  cast, fight) from the moment the transcript opened (after the gate reveals) with the revealed scene now; a change
  cues `fight` > `place` > `arrival`: amber chevron with a dot, a strip "A fight has started / You are somewhere new /
  Someone has arrived · see the scene", and an sr-only status line. Cleared when the transcript closes.
- **Other** — `StoryLog` scrolls its own `[data-log-scroll]` box (scrollIntoView would scroll the page under the
  closed transcript); `useObscuredInsets` takes a re-attach key; the room chip respects the left safe area; toasts on a
  phone sit in a layer above the transcript, below its top bar when it is open. After the ending view is dismissed on a
  phone, the transcript opens (where the finished story and Storybook button are).

**Decisions** (also in NOTES-FOR-USER "M16"): stay in the transcript after a turn plus the cue; highlight text replaces
typed text; transcript state survives reload/Back from settings via history state; no log toggle on a phone; ground
items only in the transcript; characters via their card; highlight taps focus the dialog, Reply/Talk the input; no
`inert` on the scene behind the open transcript (aria-modal + focus trap instead).

**Deviations.** No `inert` on the scene (above). The hidden-hotspot "tap twice" of M10 no longer exists on phones (taps
on tablets unchanged). On desktop the log now ends flush with the bottom of its box (about 10 px lower than with
scrollIntoView); nothing else on the 1920×1080 screenshots changed.

**Tests.** New: `src/lib/m16.test.ts` (predicate, drafts, scene cue, keyboard viewport — 11),
`src/screens/GameScreen.phone.test.tsx` (6), a StoryLog scroll-box test in `game.test.tsx` (1), `e2e/phone.spec.ts`
(5, phone project only). `e2e/fixtures.ts` drives the phone layout (`story()`, `toScene()`, `look()`, `ready()`,
`header`, `turn()` and `openSoundPanel()` open the transcript first); the existing specs got phone branches where the
behaviour changed by design (insert-then-send for hotspots and Examine, no Look button, no log toggle), none were
weakened on desktop.

**Counts (all run 2026-12-09 on this tree).** `npm run build` ok; `npm run lint` 0 warnings; `npm test`: client 492
tests / 54 files (was 474 / 52), functions 262 / 28; `test:rules` 21; `test:integration` 79 / 11 files; `test:e2e`
twice: **69 passed, 5 skipped** both times (the 5 phone-only `phone.spec.ts` tests skip on desktop; was 64).
Screenshots of 390×844, 360×640, 844×390, the simulated keyboard, highlights, transcript and combat were checked by
eye; the 1920×1080 desktop shots were pixel-compared with the M15 ones (identical except run-to-run content and the
log end above).

**Not verified (needs a real phone).** iOS keyboard with `visualViewport` (only simulated by shrinking the window), the
pull-down gesture on a real touch screen (unit-tested with synthetic touch events), notch/home-bar insets, Android Back
(simulated with `history.back()`), VoiceOver/TalkBack on the dialog, and how the 180 ms slide feels.

### M17 handoff (2026-12-09)

**A. Per-adventure media.** Everything generated for an adventure now lives under it, and nothing new is written
globally. Ids are still content hashes (`functions/src/images/hash.ts` etc., unchanged), so the same prompt in one
adventure is drawn once and edit chains keep their `parentId` links; the same id in two adventures is two documents
and two files. Exact new paths (`shared/src/firestore.ts` `paths`, `storagePaths`, `MEDIA_SUBCOLLECTIONS`):

| What | Firestore | Storage |
|---|---|---|
| Pictures (backgrounds, sprites, icons, scar and look edits) | `adventures/{adventureId}/assets/{assetId}` | `media/{ownerUid}/{adventureId}/images/{assetId}.webp`, `…/images/{assetId}-thumb.webp` (backgrounds) |
| Raw model output kept as the source of later edits | (on the asset doc) | `media/{ownerUid}/{adventureId}/sources/{assetId}` (server-only) |
| Voice clips | `adventures/{adventureId}/ttsClips/{clipId}` | `media/{ownerUid}/{adventureId}/voice/{clipId}.mp3` |
| Character themes | `adventures/{adventureId}/themes/{themeId}` | `media/{ownerUid}/{adventureId}/themes/{themeId}.mp3` |
| Crafting recipes | `adventures/{adventureId}/recipes/{pairKey}` | — |

**Data map, before → after** (every place media is written, read, keyed or referenced):

| Place | Before M17 | After M17 |
|---|---|---|
| `functions/src/images/prepare.ts` `prepareImageRequests` (called in the transactions of createAdventure, takeTurn, playerAction, ensureOrientation, craftItems) | read/created `assets/{id}`; a ready or pending global doc was a hit for every adventure | `(tx, adventureId, world, …)`: reads/creates `adventures/{adv}/assets/{id}`. Old saves (`mediaHome: 'global'`) also read `assets/{id}` for misses: a ready global doc is a hit (nothing written), otherwise a new per-adventure doc is created |
| `functions/src/images/job.ts` `runAssetJob` (claim, generate, upload, complete; `requeueWaitingChildren`) | `assets/{id}`; files `assets/{id}.webp`, `-thumb.webp`, `asset-sources/{id}` | `runAssetJob(adventureId, assetId)`: claim checks the adventure is live and gets the owner uid for the paths; parent looked up in the adventure, then (old saves) globally with source `asset-sources/{id}`; completion re-checks the adventure and deletes its own uploads if the save was deleted meanwhile |
| `functions/src/images/trigger.ts` `generateAsset` | `assets/{assetId}` | `adventures/{adventureId}/assets/{assetId}` |
| `functions/src/images/storage.ts` `assetPaths`, `AssetFileStore` | global paths | `assetPaths.main/thumb/source({uid, adventureId}, id)`, `legacySource(id)`; new `remove`, `removePrefix` (paged, 200 per page, refuses prefixes shallower than 3 segments) |
| `functions/src/callables/assets.ts` `retryAsset` | `{assetId}`; any player could re-queue any asset | `{adventureId, assetId}`; owner only; walks the waiting chain in the adventure; a non-ready global doc of an old save is copied into the adventure (charged one picture) and queued there |
| `functions/src/tts/clip.ts` (`speakLine`) | `ttsClips/{hash}`, `assets/tts/{hash}.mp3` | `adventures/{adv}/ttsClips/{hash}`, `media/{uid}/{adv}/voice/{hash}.mp3`; old saves hit a ready global clip; a clip finished after the save was deleted is removed |
| `functions/src/music/prepare.ts` `planThemes`, `job.ts` `runThemeJob`, `trigger.ts` `generateTheme`, `prompt.ts` `themePaths` | `themes/{id}`, `assets/themes/{id}.mp3`, trigger on `themes/{themeId}` | `adventures/{adv}/themes/{id}`, `media/{uid}/{adv}/themes/{id}.mp3`, trigger on `adventures/{adventureId}/themes/{themeId}`; old saves reuse a ready global theme |
| `functions/src/callables/crafting.ts`, `turns.ts` (`recipeLookup`, craft_item in a turn) | `recipes/{pairKey}` shared by everyone | read and write `adventures/{adv}/recipes/{pairKey}`; old saves fall back to reading `recipes/{pairKey}`; `uses` counted only on the adventure's own copy |
| `functions/src/callables/adventures.ts` `deleteAdventure` | deleted rooms/characters/turns/storybook, never media | `deleteAdventureFully`: (1) transaction marks `deletingAtMs` and clears the lock, (2) `recursiveDelete` of every known and every listed subcollection, (3) `removePrefix('media/{uid}/{adv}/')`, (4) delete the adventure doc. Each step idempotent; a failure leaves the save marked (closed for turns, retries, storybook, jobs) and calling delete again finishes it. Never touches global media |
| `functions/src/game/store.ts` | `refs` for the global caches | `refs.asset/assets/theme/ttsClip/recipe(adventureId, …)`; `legacyRefs` (read-only); `readsLegacyMedia(adv)`; `liveAdventureOwner`; `ownedAdventure` refuses a save being deleted |
| References inside game state (unchanged): `room.background.variants[o].assetId` and `.scars[].assetId`, `character.sprite.assetId` and `.variants[].assetId`, `item.sprite.assetId` (hotbar, ground, inventories), `adventure.thumbnailAssetId`, `character.themeId`/`themeSongUrl`, `AssetDoc.parentId`, the storybook's picture ids | ids pointing into the global collections | the same ids, resolved inside the adventure (old saves: inside the adventure, else globally) |
| Client `src/hooks/useAsset.ts`, `useThemes.ts` | listened to `assets/{id}`, `themes/{id}` | listen to `adventures/{adv}/assets|themes/{id}` of the adventure in scope (`MediaScope`, provided by GameScreen, StorybookScreen and each save card); when that doc does not exist, also `assets|themes/{id}` (old saves), and the adventure's own doc wins once it exists (`src/hooks/mediaDoc.ts`). Caches keyed by adventure and id |
| Client `Scene.tsx` retry | `retryAsset({assetId})` | `retryAsset({adventureId, assetId})` |
| `firestore.rules` | `assets`, `recipes`, `themes` readable by any player; `ttsClips` server-only | adventure media readable by the owner only (the existing adventure-subcollection rule); the global collections stay readable by players, read-only (old saves) |
| `storage.rules` | `assets/**` public read | `media/{uid}/{adventureId}/{kind}/{file}`: read only by `uid`, never `sources/`; no client writes anywhere; legacy `assets/**` stays public-read (old saves' download URLs) |

`AdventureSchema` gained `mediaHome: 'global' | 'adventure'` (default `'global'`, so every save without the field is
an old save; `createAdventure` writes `'adventure'`) and `artStyleId`. `AdventureDoc` gained `deletingAtMs`. The saves
list hides a save that is being deleted. Who pays (for M18): every media document sits under an adventure whose
`ownerUid` is also the first segment of its Storage path; jobs take the uid from the adventure, and `retryAsset` and
`speakLine` are owner-only, so "who pays" is always "the adventure's owner".

Cleanup of legacy global media: `scripts/legacy-media.mjs` (`npm run legacy-media -- --project <id> [--bucket <b>]
[--apply]`), dry run by default, in the style of `scripts/allowlist.mjs`. Keeps every global picture any document under
any adventure mentions (and its parent chain), every mentioned theme, and all global voice clips and recipes while any
old save remains; deletes the rest and stray files under `assets/` and `asset-sources/`. Never run against live by the
build agent; tested against the emulators only.

**B. Art style.** `shared/src/artStyles.ts` `ART_STYLES` (10 styles, technique and look only), `ArtStyleIdSchema`,
`adventureArtStyle(presetLine, id)`. `CreateAdventureRequest.artStyle` is optional and validated against the list
(`invalid-argument` otherwise). `createAdventure` stores `artStyleId` and the style's prompt sentence as the adventure's
`artStyle` (the field every picture prompt and key already uses), so it reaches backgrounds, sprites, icons and, through
`chosenStyleLine` in `functions/src/images/prompts.ts`, the scar and look edit prompts; the storybook reuses the
adventure's own pictures. "Default" sends nothing: `artStyleId: null`, the preset line, prompts byte-for-byte as before
(pinned by `functions/src/images/artStyle.test.ts`: a SHA-256 over 40 prompts of the four presets computed on the M16
code at 18158b7). Old saves keep their stored `artStyle`. UI: a native `<select>` on the new-adventure screen, "Default
(suits the setting)" first, with a one-line hint.

**C. No preset enemies or traders.** `ENGINE_FOES` and `ENGINE_TRADERS` are gone. `startTurn` now returns
`castWanted` when an overdue fight needs someone new (nobody hostile here) or the trader is overdue; the pipeline
(`runStoryTurn`) then makes one dedicated call (`functions/src/game/cast.ts` `writeOwedCast`; tags `cast-foe` /
`cast-trader`; flat JSON schema; zod plus `normalizeToolArgs`, then `spawn_character` validation; a name already in the
story is refused; one retry with the reason; at most `CAST_CALL_TIMEOUT_MS` = 25 s for both attempts, taken from the
turn's model budget before the orchestrator) and re-runs `startTurn` on the same world with `EngineOptions.cast`. No
usable answer: nothing is staged, the debt stays owed, the turn plays on. A foe is clamped to the act budget like any
spawned character and then to the old owed-fight ceiling (`capFoeStats`, keeps "stays winnable"); a trader gets fixed
modest stats and trust 10, its wares are clamped by `spawn_character` like any inventory. All M13 safeguards are
unchanged and are checked before the call is asked for (no call while hurt, on the last life, past `softTurnLimit`, or
where a quest-needed hostile stands). One call per turn at most (trader first, as before). The demo storyteller answers
both tags (`demoFoe`, `demoTrader`: kind-based names, never reused, no "pedlar"); its own orchestrator merchant Pedlar
Quill is unchanged (a storyteller wrote him).

**Decisions / deviations:** see NOTES-FOR-USER "M17". In short: the old FOE_STATS ceiling still caps engine-staged foes
after the act budget (the spec said "clamped like any spawned character"; this keeps M13's winnability guarantee);
trader stats are fixed rather than proposed; the cleanup script keeps a global picture if any per-adventure document
mentions the same content id (safe side); global voice clips and recipes cannot be matched to saves, so they are kept
until no old save remains; new adventures never read the global media at all; retrying a never-finished global picture
of an old save makes (and charges) a per-adventure copy.

**Tests.** New: `functions/src/game/cast.test.ts` (7), `functions/src/images/artStyle.test.ts` (3),
`functions/test/integration/mediaLifecycle.int.test.ts` (8: full delete, paged delete, delete retried after a failure,
a picture finishing during the delete, old save reads and edits global pictures and deleting it keeps them, new adventure
never reads global, the cleanup script dry-run/apply/repeat, its refusals), `tests/rules/rules.test.ts` "per-adventure
media (M17)" (5), `useAsset.test.tsx` (+3), `NewGameScreen.test.tsx` (+1), art style in `adventure.int.test.ts` (+1).
Updated for per-adventure media: images, combat, crafting, m8, m9, adventure integration tests (cross-adventure cache
hits became "each adventure its own copy"), m13 engine tests (asked-for cast instead of stock characters),
`prepare.test.ts`, `job.test.ts`, `sizeCap.test.ts`, `music.test.ts`, client tests (`MediaScope`, retry carries the
adventure).

**Counts (all run 2026-12-09 on this tree).** `npm run build` ok; `npm run lint` 0 warnings; `npm test`: client 497
tests / 54 files (was 492 / 54), functions 274 / 30 (was 262 / 28); `test:rules` 26 (was 21); `test:integration`
twice: 88 / 12 files both times (was 79 / 11); `test:e2e` twice: **69 passed, 5 skipped** both times (same as M16).

**Not verified.** Whether `firebase deploy` changes the two triggers' document paths in place (fallback in NOTES);
the cast call against the real model (prompt quality, JSON first time, its time); the cleanup script against a real
project (emulators only, by design); the cost figures (estimates).

### M18 handoff (2026-12-08)

Built by the build agent; tested against MockGemini and the emulators only (no real Gemini call, no deploy, no real
secret set).

**What was built.** A stranger who signs in gets the key screen instead of the dead end; with a valid own key they play,
and every model call for them uses their key only. Server: `shared/src/byok.ts` (summary and request schemas, the loose
format check, `maskedKey`); `functions/src/byok/crypto.ts` (AES-256-GCM, random 12-byte IV, AAD `byok:v1:<uid>`, secret
`BYOK_ENCRYPTION_KEY`, fixed public fallback only in the Functions emulator); `functions/src/byok/store.ts` (the
server-only record `byokKeys/{uid}`: ciphertext + `keyId`, `last4`, `addedAtMs`, `lastValidatedAtMs`, `status`,
`problem`; an undecryptable record is marked invalid); `functions/src/byok/problems.ts` (classifies Google errors:
invalid / billing / free_tier / quota / denied / network / other; `redact` strips keys and key fragments from text);
`functions/src/gemini/resolve.ts` (the one choke point; see below); `functions/src/gemini/mockKeys.ts` (`MockKeyView`:
words in a fake key make the mock fail the way Google would, and its errors echo the key, to test redaction);
`GeminiProvider.listModels` (Real: `models.list`, page size 5, 10 s; Mock: canned); callables `setGeminiKey` (format →
attempts cap → rate limit → free list call → encrypt and store) and `removeGeminiKey`; `requirePlayer` admits the guest
list or a valid key (key access not cached) and returns how (`via`); `getAccess` returns `via` and the key summary;
`errors.ts` maps key problems to friendly `gemini_key` errors (or `not_invited` / `key_invalid` for a refused key).
Rules: `player()` = verified Google and (listed or `get(byokKeys/uid).status == 'valid'`); `byokKeys` and
`byokAttempts` deny all client access. Client: `KeyScreen` (two sentences, `KeyForm`, `KeyGuide`), `AccessGate` routes
`not_invited` / `key_invalid` there and provides `AccessContext`; Settings `KeyGroup` ("Your key ••••abcd, added …",
Replace, Remove with confirm); `KeyProblemLink` on turn / new-game errors with reason `gemini_key`; the scene names key
problems on failed pictures (free tier explained once per session); `toCallError` reads `details.problem` (only quota
stays retryable).

**Every model call site and how it gets its key.** All go through `resolve.ts`; nothing else can reach a provider (a
static test fails if any other non-test file mentions `GEMINI_API_KEY`, reads `process.env` for it, calls
`defineSecret` outside `byok/crypto.ts`, builds `RealGemini`, or calls `getMockGemini`).
- `createAdventure` → `generateSetup(await geminiForPlayer(player))`
- `takeTurn` → `runStoryTurn(await geminiForPlayer(player))`: orchestrator, narrator, memory summaries, owed foe/trader
  cast calls all use that provider
- `craftItems` → `proposeRecipe(await geminiForPlayer(player))`
- `speakLine` → `synthesiseClip(…, { gemini: () => geminiForPlayer(player) })` (resolved only on a cache miss)
- `getStorybook` → `storybookFor(…, () => geminiForPlayer(player))`
- `generateAsset` trigger → `runAssetJob` → `geminiForOwner(adventure owner uid)` (pictures and edits)
- `generateTheme` trigger → `runThemeJob` → `geminiForOwner(adventure owner uid)`
- `setGeminiKey` → `checkPlayerKey(key)`: `listModels` only, on the submitted key
`geminiForPlayer`: listed → owner key; else valid stored key → that key; else (emulator bypass) → owner (mock); else
refused. `geminiForOwner(uid)` does the same with the address from Firebase Auth (verified Google address on the list).
Every provider is wrapped (`BoundGemini`): errors are redacted and lose their cause; on a player key they are
classified, recorded on the record, and become `KeyProblemError`. No path retries on the owner's key.

**How "never the owner's key" and "never leaked" were proven** (`functions/test/integration/byok.int.test.ts`, 13
tests, guest list enforced with the real Firestore lookup). A recording transport builds every provider and logs each
call with its credential. A key player's full mock adventure (setup, craft, turns, the owed-trader cast call, talking
to the merchant for a theme, voice, pictures, theme job, storybook) must show tags setup / orchestrate / narrate /
cast-trader / craft / storybook and methods text / image / tts / music, and **zero calls with anything but their key**.
Positive controls: a listed player's calls are all on the owner placeholder; a listed player with a stored key never
uses it; a replaced key is used from the next call on. The leak test plays with good, free-tier, revoked, invalid,
network-failing and over-quota keys (whose mock errors contain the key), then greps every Firestore document (recursive),
every Storage object name and metadata, every captured console line and every callable response for each key, the key
minus its last 4, and every 12-character window: no hits (with a sanity check that the raw mock error does contain the
key). The e2e spec repeats the Firestore grep after real browser play.

**New callables and secret; deploy steps.** `setGeminiKey`, `removeGeminiKey` (Cloud Run `setgeminikey`,
`removegeminikey`: need the public invoker binding). Secret `BYOK_ENCRYPTION_KEY`, set once before deploying:
`openssl rand -base64 32 | tr -d '\n' | firebase functions:secrets:set BYOK_ENCRYPTION_KEY --data-file=-`. Mounted by
the seven model-calling functions (with `GEMINI_API_KEY`) and by `setGeminiKey` (alone). Rules change (deploy together).

**Limits.** `RATE_LIMITS.keySubmit` 3 at once, then 1 per 20 s; `DAILY_KEY_FAILURES` 10 refused keys per user per UTC
day (network trouble not counted; at the cap Google is not asked). Daily caps and rate limits for play are unchanged
and apply to key players; I recommend keeping them (Firebase cost, runaway-client protection); `DAILY_IMAGE_LIMIT` (100)
is the one a key player might reasonably want raised.

**Decisions / deviations:** see NOTES-FOR-USER "M18". In short: listed + key → owner key (default kept); one
server-only record read by the rules with `get()`; key access never cached; loose format check (Google's newer
`AQ.` auth keys); free tier is a recorded problem (text plays, media skipped 30 min after a refusal); emulator fallback
encryption key; the attempts counter survives removal; the cost sentence adds "plus a little for text, voices and
music" because the README figures cover pictures only.

**Guide sources** (read 2026-12-08; `ai.google.dev` docs now redirect to `aistudio.google.com/docs`):
aistudio.google.com/docs/api-key, /billing, /pricing, /rate-limits, /terms, /api-errors.md, /troubleshooting;
docs.cloud.google.com/billing/docs/how-to/budgets, /budgets-spend-caps, /modify-project;
docs.cloud.google.com/docs/authentication/api-keys; docs.cloud.google.com/resource-manager/docs/delete-restore-projects.
Full list with what each supports in NOTES-FOR-USER "M18".

**Tests.** New: `shared/src/byok.test.ts` (3), `functions/src/byok/byok.test.ts` (crypto, classification, redaction),
`functions/src/gemini/resolve.test.ts` (static choke-point scan, routing, `checkPlayerKey` ok / invalid / network
with only a list call, owner-path scrubbing), guard tests (key callables unguarded but signed-in only, `setGeminiKey` verified-Google only;
which function mounts which secret), `allowlist.test.ts` (+M18 block), `tests/rules/rules.test.ts` "own Gemini key
(M18)" (3), `functions/test/integration/byok.int.test.ts` (13), client `access.test.tsx` (+6: key screen field
attributes, guide collapsed with the exact title and its topics, field emptied on submit and nothing in storage,
refusals, key_invalid banner, Settings key group), `e2e/byok.spec.ts` (2 × 2 projects). Updated (legitimate contract
changes): `getAccess` answers now include `via` and `key`; `requirePlayer` returns a `Player`; the not-invited heading
became the key screen's in `access.test.tsx` and `e2e/access.spec.ts`; `toCallError` has `problem`; API mocks gained
the key callables.

**Counts (all run 2026-12-08 on this tree).** `npm run build` ok; `npm run lint` 0 warnings; `npm test`: client
506 tests / 55 files (was 497 / 54), functions 307 / 32 (was 274 / 30); `test:rules` 29 (was 26);
`test:integration` twice: 101 / 13 files both times (was 88 / 12); `test:e2e` twice: **73 passed, 5 skipped** both
times (was 69 + 5; the 4 new are `byok.spec.ts` on desktop and phone). The harness test was flaky at first (the demo
storyteller sometimes puts a quest item first in the hotbar, and crafting refuses quest items before any model call);
it now crafts two items no quest needs, before any fight, and passed 10 of 10 repeated runs.

**Not verified.** Anything against the real Gemini API: whether `models.list` is free and fast with a real key, the
exact error texts Google returns for revoked / unbilled / free-tier keys (classification follows the documented error
table plus the free-tier text seen live on 2026-12-06), and whether AQ.-style keys pass the format check (no official
format). The deploy itself (secret mount, invoker bindings). The AI Studio UI labels in the guide are the docs' own;
the UI was not clicked through.

### M19 handoff (2026-12-09)

Built by the build agent; tested against MockGemini and the emulators only (no real Gemini call, no deploy, nothing run
against the live project).

**What was built.** Three access levels with `allowlist/{email}` as the one source of truth: `funding` absent/`'owner'`
→ owner-funded (all live entries, unchanged), `'own'` → approved (own key only), anything else → nobody; optional `uid`
binds a page approval to one account; `admin: true` set only by `npm run allowlist -- admin`. Server: guards
`requirePlayer` (owner-funded, or approved with a valid key), `requireMember` (the two key callables), `requireAdmin`
(fresh read on every call) in `functions/src/access/allowlist.ts`; new callables `requestAccess`
(`functions/src/callables/accessRequests.ts`; `accessRequests/{uid}` + counters in `accessMeta/requests`; 20/day, 50
pending, 7-day cool-off) and `adminListAccess`, `adminDecideRequest`, `adminSetFunding`, `adminRevokeAccess`
(`functions/src/callables/admin.ts`); `getAccess` returns `level`, `admin`, `request`, `pendingRequests`; who pays is a
fresh read per model call (`fundingNow` in `resolve.ts`); revoke deletes entry + keys (by uid and by address; key
records now carry `email`) + marks the request revoked in one transaction; `ping` is guarded. Rules: `player()` =
verified Google ∧ entry exists ∧ bound to me (if bound) ∧ (owner-funded ∨ (own-funded ∧ valid key)); `accessRequests`,
`accessMeta` deny all. Client: `RequestScreen` (who you are, optional note ≤ 300, Request access, persistent
sent/declined/revoked state), `KeyScreen` only for approved (`key_needed` / `key_invalid`), `AdminScreen` at `#/admin`
(admin only; others redirected to `#/`), user-menu Admin link with a waiting-count badge. Script: `admin`, `unadmin`,
`list` shows who pays and who is admin, `add` switches own → owner, `remove` deletes stored keys.

**Callable × level**, the proof that a stranger reaches nothing costly, caps, deploy steps, decisions and deviations:
NOTES-FOR-USER "M19". Deploy in short: `npm run allowlist -- admin <you>`; `firebase deploy`; public invoker for
`requestaccess adminlistaccess admindeciderequest adminsetfunding adminrevokeaccess`; move a friend to their own key with
the switch on the admin page.

**Deviations:** `ping` guarded; script entries not uid-bound; allowlist self-`get` rule kept; moving a friend is one
switch instead of remove + approve (both work); no per-user cap override; `requestAccess`/`getAccess` not rate-limited
(caps bound the writes); revoke shares decline's 7-day cool-off; script `remove` deletes keys; pictures are paid by the
funding at draw time; "Own key: Yes" means a valid key; emulator bypass never bypasses the admin guard; e2e fake keys
are now random (the address is stored beside the key record, so keys built from it tripped the leak grep).

**Tests.** New: `shared/src/access.test.ts` (4), `functions/src/access/requests.test.ts` (3),
`functions/test/integration/access.int.test.ts` (15), `src/screens/AdminScreen.test.tsx` (7), `e2e/admin.spec.ts`
(3 × 2 projects; `--repeat-each=5` with access/byok specs: 90/90). Extended: guard test (open/member/admin lists, one
lookup and no key lookup for strangers, admin flag re-read), `allowlist.int.test.ts` (every callable with valid input as
a stranger: refused, no writes, zero mock calls of any kind; approved-without-key reaches only the key callables; script
admin/unadmin/list/add/remove), `byok.int.test.ts` (strangers go through request → approve; "M19: switching who pays"
own → owner mid-call → owner → own, and owner → own without a key), rules (+4), client `access.test.tsx` (request screen,
key screen only for approved, mid-session revoke/key_needed, +4 request-screen tests). Updated legitimately: M18
strangers pasting a key now request and get approved first (integration, e2e); the not-invited heading is "Ask to play".

**Counts (2026-12-09, this tree).** `npm run build` ok; `npm run lint` 0 warnings; `npm test`: client 522 / 57 files (was
506 / 55), functions 378 / 33 (was 307 / 32); `test:rules` 33 (was 29); `test:integration` twice: 121 / 14 files both
times (was 101 / 13); `test:e2e` twice: **79 passed, 5 skipped** both times (was 73 + 5; the 6 new are `admin.spec.ts` on desktop and phone).

**Not verified.** The deploy (invoker bindings, rules + functions together), Auth `getUsers` lookups on the live
project (the admin list fills names best-effort and is skipped on demo projects without the Auth emulator), and anything
against the real Gemini API.
