# Playtest round 3 — M16, M17 and M18

Source: owner's message of 2026-12-09. Same branch as round 2 (`feature/playtest-round-2`);
commit per milestone; **push the branch when all three are done; no merge to master, no deploy**.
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
