# M2 — orchestrator

Read `.planning/README.md` first for decisions, architecture and protocol.

## Scope

**M2 — Orchestrator and text turn loop.** `createAdventure` (preset → outline, art style, first
room) and `takeTurn` as above; prompts; context builder; turn history. Client: new-game screen with
presets and premise, adventure list/resume, bottom text input, hideable story log.
*Done when:* an emulator integration test plays a scripted 5-turn adventure with MockGemini, and
it is playable in text in the browser.

## Added requirement: saves

See "Saves" in README. Implement in this milestone: the 5-save limit in `createAdventure`,
auto-save on every step with a saved indicator, `renameAdventure` and `deleteAdventure` callables,
and the saves screen (list, resume, rename, delete with confirmation). Thumbnails arrive with M3.
Tests: sixth create is rejected; delete frees a slot and removes subcollections; non-owners cannot
rename or delete.

## Handoff

**Status: done** (commit on `build/find-your-own-adventure`). `npm run build`, `npm run lint`, `npm test` (root 95 + functions 38),
`npm run test:rules` (7) and `npm run test:integration` (6) pass. Driven in headless Chromium against the emulators at 390×844
(phone, plus a rotation to 844×390) and 1920×1080 with the demo storyteller: sign in, create, 5 turns, combat, drop/pick up,
hide/show log, rename, resume, delete. No console errors.

**Callables** (all `onCall`, auth required, zod-validated with the shared schemas in `shared/src/api.ts`; errors are `HttpsError`
with `details.reason` from `functions/src/callables/errors.ts`: `saves_full`, `daily_quota`, `turn_in_progress`, `stale_turn`,
`adventure_ended`, `storyteller_unavailable`). Every request that can change state carries `orientation: 'portrait'|'landscape'`.
| Callable | Request → Response | Notes |
|---|---|---|
| `createAdventure` | `{ preset, premise?, orientation }` → `{ adventureId }` | LLM setup (JSON, 1 retry) → engine `createAdventure` → one transaction re-checks `MAX_SAVES` (and reads+writes `users/{uid}` so concurrent creates serialise). Counts 1 quota unit. Art style = fixed per-preset line (`PRESET_STYLES` in `functions/src/game/prompts.ts`). |
| `takeTurn` | `{ adventureId, text (≤500), orientation, expectedTurn? }` → `{ n, turn, narration, status }` | claim txn (owner, active, lock, `expectedTurn`, quota; sets `lock`) → load world + last 8 log entries → `runStoryTurn` (pipeline.ts) → commit txn (lock token check, writes adventure + changed rooms/characters + `turns/{n}`, clears lock, sets `updatedAtMs`). Failure before commit: nothing written, lock released, `lastError {message,input,atMs}` set, quota refunded. |
| `playerAction` | `{ adventureId, action, orientation }` → `{ n \| null, status, reason, narration }` | No LLM. `action` = engine `PlayerAction` minus `craft` (refused at the boundary until M5). One transaction. Rejected actions write nothing and return `status:'rejected'` (not an error). Blocked while a turn holds the lock. |
| `renameAdventure` | `{ adventureId, title (1–100, trimmed) }` → `{ ok }` | Owner only; keeps `updatedAtMs`; safe during a turn (the turn commit keeps the fresh title). |
| `deleteAdventure` | `{ adventureId }` → `{ ok }` | Owner only; `recursiveDelete` of the doc + `rooms`/`characters`/`turns`; `assets/`, `recipes/` untouched. |
| `ensureOrientation` | `{ adventureId, orientation }` → `{ changed }` | Initialises the current room's background variant for that orientation (engine `ensureOrientation`). No-op while a turn is in flight. The client calls it when the room has no variant for the current orientation. |
| `ping` | unchanged (M0) | UI button removed. |

**Turn pipeline internals** (`functions/src/game/`): `prompts.ts` (system prompts for setup / orchestrator / narrator, `PRESET_STYLES`
with art-style + tone per preset, `wrapPlayerInput` / `sanitizeUntrusted` — player text and premise are fenced in
`<player_input>`/`<premise>` and declared untrusted), `context.ts` (`buildTurnContext`: story + act outline, pacing directive and why
advance/end are blocked, act budgets, player + hotbar with ids, current room exits/ground/hotspots, present characters with
`trustEffects` and memory, combat, known places, start-of-turn events, recent log; `buildNarratorContext`: resolved summaries minus
`image_requested`/`turn_started`/`checkpoint_taken`, plus story-relevant refusals), `pipeline.ts` (`runStoryTurn`: `startTurn` →
up to `MAX_TOOL_ROUNDS`=4 orchestrator rounds with `toolDeclarations()`, each round `applyToolCalls` + `mergeResolutions`, answers with
`outcomeToFunctionResponse` (model parts echoed back for thought signatures); at most `MAX_TOOL_CALLS_PER_TURN`=12 calls, extras
answered as rejected; then the narrator (`toolMode:'none'`); orchestrator errors throw `StorytellerError`, narrator errors fall back to
event summaries; `generateSetup`; `actionNarration`), `store.ts` (Firestore load/save, `changedDocs` diff, quota transactions),
`quota.ts` (pure), `images.ts` (M3 seam), `demoStoryteller.ts` + `provider.ts` (below). Limits: `functions/src/config/limits.ts`
(`DAILY_TURN_LIMIT`=300, rounds, call cap, `TURN_LOCK_TTL_MS`=150 s, function timeout 120 s, narration cap).

**Firestore write layout**
- `adventures/{id}` = `AdventureDoc` (`shared/src/adventureDoc.ts`) = engine `Adventure` + `logSeq` (next log index), `lock`
  (`{token, kind, input, startedAtMs}` or null), `lastError` (`{message, input, atMs}` or null). The engine never sees the extra
  fields (`AdventureSchema.parse` strips them). `updatedAtMs` is set on every turn/action write ("last played").
- `adventures/{id}/rooms/{roomId}`, `.../characters/{charId}`: whole docs, rewritten when they differ from the loaded world.
- `adventures/{id}/turns/{n}`: `TurnRecord`. **`n` is the log sequence, not the story turn** (0 = opening written by
  createAdventure, direct actions get entries too); `storyTurn` (new field on `TurnRecordSchema`) = `adventure.turn` after the entry.
  `input.kind`: `system` (opening) | `text` | `action` (`ref` = action kind). Events, rolls and outcomes are stored in full.
- `users/{uid}`: `{ quota: { day: 'YYYY-MM-DD' (UTC), turns }, lastCreatedAtMs, createdAtMs }` (server-only, not client-readable).
- No rules change was needed; rules tests now also cover the client's list queries.

**Where image requests surface for M3**: `functions/src/game/images.ts` → `prepareImageRequests(tx, world, requests)` is called inside
every persisting transaction (create, turn commit, action, ensureOrientation) after all reads and before any writes, with
`imageRequestsOf(events)` (or the requests from `ensureOrientation`). M2 returns the world unchanged; requests also stay recorded as
`image_requested` events in `turns/{n}.events`. M3: compute hashes, `tx.get(assets/{hash})`, create pending docs, return
`withAssetId(...)` worlds — callers diff the returned world against the loaded one, so every touched doc is written.

**Client** (`src/`)
- Routing: hash routes in `lib/route.ts` (`#/` saves, `#/new`, `#/play/<id>`), `App.tsx` picks the screen inside `AuthGate`.
- Screens: `screens/SavesScreen.tsx` (+ presentational `components/SaveList.tsx`: up to 5 slots, title / preset / act / turn / last
  played, Resume, inline Rename, Delete with `ConfirmDialog`, "New adventure" disabled at 5 with a hint; thumbnails are M3),
  `screens/NewGameScreen.tsx` (4 presets + optional premise, pending/error/retry, "saves full" link), `screens/GameScreen.tsx`
  (header with act/turn + `SavedIndicator`, `ScenePlaceholder` (M3 replaces with `<Scene>`, keep the box), `StoryLog` (player input
  bubbles, narration, "What happened" event summaries, pending entry; hidden log shows only the latest entry; preference in
  localStorage), `CombatPanel` (attack per enemy with weapon choice, defend, flee), `PlayerPanel` (HP, gold, lives, items with
  Use/Drop/"Use on…", ground items to pick up, exits as input suggestions), `TurnInput` (Enter sends, text kept until success)).
  Pending, local error + Retry, server `lastError` + Retry, "turn in another window" (from `lock`), rejected-action notices, ended banner.
- Hooks: `hooks/useSaves.ts` (owner query, client-side sort), `hooks/useAdventureLive.ts` (adventure doc, current room, characters
  `where roomId == current`, last 60 `turns` by `n`). `lib/orientation.ts` (`useOrientation`: portrait if height ≥ width),
  `lib/errors.ts` (`toCallError` → message, reason, retryable), `lib/time.ts` (`timeAgo`, `useNow`). `api.ts` has one wrapper per
  callable (story calls use a 130 s timeout).
- Layout: mobile-first column (`h-dvh`, safe-area padding, `viewport-fit=cover`, `interactive-widget=resizes-content`, 44 px
  targets); a custom Tailwind variant `wide:` (in `index.css`: ≥1024 px, or landscape ≥640 px) switches to scene-left /
  story-right. The controls area scrolls (max 45 dvh) so the input stays visible on short screens.

**Local play**: `npm run emulators` + `npm run dev:emulators`. In the Functions emulator, MockGemini gets the deterministic demo
storyteller (`functions/src/game/demoStoryteller.ts`, installed by `game/provider.ts` only when `FUNCTIONS_EMULATOR=true`): keywords
like "go north" / "go back", "hello", "attack", "take the rope", "search", "use <item>", "rest", "burn", "onward", "finish". It
parses the context text (a unit test keeps the two in sync). The emulator logs a harmless Secret Manager 403 for `GEMINI_API_KEY`;
`echo GEMINI_API_KEY=unused > functions/.secret.local` silences it.

**Tests and how to run them**
- `npm test` — client (jsdom: API wrappers, SaveList, game components, NewGameScreen, lib) + shared + `functions` unit tests
  (prompts, quota, context builder, pipeline with MockGemini incl. chaining/limits/failures, demo storyteller playing 5 turns).
- `npm run test:integration` — **separate** (needs Java): `firebase emulators:exec --only firestore` running
  `functions/test/integration/adventure.int.test.ts` (config `functions/vitest.integration.config.ts`). Callables run in-process
  against the Firestore emulator with a scripted MockGemini: scripted 5-turn adventure + direct actions + rename + orientation; sixth
  create rejected (before any LLM call) and two concurrent creates for the last slot (exactly one wins); delete frees a slot, removes
  subcollections, keeps `assets`/`recipes`; non-owner turn/action/rename/delete/reorient refused; concurrent turn guard (lock,
  simultaneous submits, stale `expectedTurn`, rename mid-turn survives); Gemini failure saves nothing, keeps input, refunds quota;
  daily quota error.
- `npm run test:rules` — unchanged command, 2 new cases.
