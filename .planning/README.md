# Find Your Own Adventure — milestone plan

## Context

The repo is a bare Vite + React 19 + Tailwind 4 scaffold with Firebase Hosting config and an
initialised Firebase app (`src/firebase.js`, project `dynamic-adventure`). Nothing of the game exists.
The goal is an AI-generated adventure game: a Gemini orchestrator drives story through tool calls,
code enforces all rules, and Gemini image models draw layered scenes (background + transparent
sprites) that are edited in place as the world changes.

Decisions from clarification:

| Topic | Decision |
|---|---|
| Backend | Cloud Functions (v2, TypeScript). Gemini key and all rules server-side. Needs Blaze plan. |
| Billing | Billing-enabled Gemini key; aggressive caching; per-player daily image cap in code. |
| World | Private world per adventure; global shared asset cache and crafting recipes. |
| Auth | Google sign-in only. |
| Setting | Player picks a preset (fantasy, sci-fi, noir, horror-lite) plus optional free-text premise; one art style per adventure. |
| Music | Character themes via Google Lyria (clip model) on the same Gemini key, on by default, generated once per named character and cached. Added as M9. |
| Settings | One settings screen; most player-facing behaviour is configurable (audio, display, play, optional generation). Server caps stay in code. Added as M9. |
| Language | TypeScript everywhere, shared types between client and Functions. |
| Screens | Mobile-first; also supports HD desktop. Backgrounds come in two orientations (portrait for small screens, landscape for desktop), generated only for the orientation the player is actually using. Image generation is capped at the HD tier (about 1K on the long edge): never request 2K/4K, even on larger displays — scale up in CSS instead. |
| Saves | Up to 5 saved games per player. Every turn auto-saves (state is persisted server-side on each step; there is no manual save). Players manage saves themselves: list, resume, rename, delete. |
| Autonomy | Commit per milestone, emulators + mocked Gemini only. No deploys, no paid calls. |

Defaults I am assuming (change before approval if wrong): adventure length about 25–40 turns;
player death restarts from the checkpoint taken on entering the current room; 8-slot hotbar;
English only.

## Firebase / Google setup the user must do

Needed before the **live deploy and smoke test** (not before emulator-based implementation):

1. **Blaze plan**: Console → Upgrade. Set a budget alert (e.g. $10) in Google Cloud Billing.
2. **Authentication** → Sign-in method → enable **Google**; set support email. Confirm `localhost`
   and the Hosting domain are in Authorized domains.
3. **Firestore** → Create database, Native mode, production rules, pick a region (e.g. `us-central1`
   or `northamerica-northeast1`). Region cannot be changed later.
4. **Storage** → Get started, same region. Default bucket.
5. **Project settings → Your apps**: confirm the web app exists and `.env.local` holds its config
   (`VITE_FIREBASE_*`, see `.env.example`).
6. **Gemini API key**: create in Google AI Studio on a billing-enabled Cloud project (same project
   is simplest). Store it with `firebase functions:secrets:set GEMINI_API_KEY` — never in `.env`
   with a `VITE_` prefix.
7. Optional: **App Check** (reCAPTCHA Enterprise) to stop non-app clients calling the functions.

Needed locally **before implementation starts**: `firebase login` done once, and a JDK 21+
installed (Firestore emulator needs Java). If Java is missing the subagents will fall back to
unit tests only and note it.

## Architecture

```
src/            React client (TS): screens, scene renderer, hotbar, input, Firestore listeners
functions/      Cloud Functions v2 (Node 22, TS): callables, triggers, Gemini clients
shared/         Types, zod schemas for tool calls, pure rules engine (no Firebase imports)
.planning/      Plan and notes
```

**Turn pipeline** (`takeTurn` callable, one Firestore transaction for state changes):
1. Load adventure state; build compact context (room, characters present with memory + trust,
   inventory with tags, act outline, tension, last ~8 turns).
2. Gemini text call with function declarations → proposed tool calls.
3. Validate each call with zod; the rules engine in `shared/` accepts, modifies or rejects it and
   rolls any dice with a seeded server-side RNG.
4. Second Gemini call narrates the *resolved* outcomes only (it never decides results).
5. Persist state, turn record, and any `assets/{hash}` docs with `status: pending`.

**Tools the orchestrator may propose**: `move`, `create_room`, `spawn_character`, `speak`,
`give_item`, `take_item`, `use_item` (skill check against tags), `attack`/`damage`, `scar_room`,
`alter_character_appearance`, `adjust_trust`, `advance_act`, `end_adventure`.

**Image pipeline**: `onDocumentCreated('assets/{hash}')` trigger generates or edits the image and
uploads to Storage; clients watch the asset doc and show a shimmer placeholder until ready.
Asset id = hash of (kind, normalised prompt, art style, parent asset id). Edits (scars, wounds,
armour) are children of a base asset, so every variant stays keyed to its base.
Transparent sprites: use native alpha output if the current model supports it; otherwise generate
on a flat chroma colour and key it out server-side with `sharp`. M3 verifies which against current
docs. All model ids live in one file, `functions/src/config/models.ts`, and M0 confirms the current
Gemini text, image and TTS model ids from the official docs rather than from memory.

**Screens and image sizes** (applies to every UI and image milestone)
- Layout is designed for a phone in portrait first (touch targets, on-screen keyboard, safe areas,
  `100dvh`), then widened for desktop up to and beyond 1920×1080.
- The client reports its orientation class with each request: `portrait` (small/tall screens) or
  `landscape`. Room backgrounds are generated in a matching aspect ratio (about 9:16 portrait,
  16:9 landscape) so the image fills the screen with little cropping. Orientation is part of the
  asset hash.
- Only the orientation in use is generated. If the same adventure is later opened in the other
  orientation, that variant is generated on demand, and the room's scar edits are replayed onto it.
- Hotspots and character slots are stored per orientation in 0–1 coordinates.
- Resolution cap: one constant in `functions/src/config/models.ts` pins image output to the HD
  tier (the model's ~1K size). No code path may request a larger size; screens above HD upscale
  with `object-fit: cover`. Sprites and item icons use the smallest size that looks sharp.

**Saves**
- A save is an `adventures/{id}` document; state is written at the end of every `takeTurn`, craft,
  drop and combat action, so closing the tab never loses progress. The UI shows a small "saved"
  indicator after each step.
- Limit of 5 per player, enforced in `createAdventure` inside a transaction (constant
  `MAX_SAVES = 5` in `shared/`). Finished adventures count toward the limit until deleted.
- Saves screen (the signed-in home screen): each slot shows title, preset, act, turn count, last
  played time and a thumbnail of the current room; actions are resume, rename and delete (with
  confirmation). At 5 saves, "New adventure" is disabled with a prompt to delete one.
- Callables: `renameAdventure`, `deleteAdventure` (owner only; deletes the adventure and its
  subcollections; shared `assets/` and `recipes/` are kept because other players reuse them).

**Firestore**
- `users/{uid}` — profile, daily image/turn quota counters.
- `adventures/{id}` — owner, preset, art style, three-act outline, act, tension, player (hp, stats,
  hotbar), current room, combat state, checkpoint, status, RNG seed.
- `adventures/{id}/rooms/{roomId}` — description, exits, background asset chain (scars), hotspots
  `{id,label,x,y,w,h}` in 0–1 coords, fixed character slots, ground items.
- `adventures/{id}/characters/{id}` — attributes, stats, base sprite asset, variant map, memory
  summary, trust, voice, `themeSongUrl?`.
- `adventures/{id}/turns/{n}` — input, narration, resolved events, dice rolls.
- `assets/{hash}` — global image cache. `recipes/{sortedPairKey}` — global crafting cache.

Security rules: clients read only their own adventures and read `assets`; **all writes go through
Functions** (admin SDK). Storage: public read under `assets/`, no client writes.

## Implementation protocol

- Run milestones strictly in order, one `Agent` call each with `model: "opus"`, briefed with
  `.planning/README.md`, its milestone file, and the previous milestone's handoff summary.
- Each subagent: implement, run build + lint + tests, append to `.planning/NOTES-FOR-USER.md`
  (assumptions, deviations, anything needing the user), update its milestone file with a short
  handoff, and commit on the branch.
- I check each result (run the tests myself) before starting the next. Never stop unless fully
  blocked; anything non-blocking goes into the notes for the end report.
- No `firebase deploy`, no real Gemini calls, no pushes.

## Verification

- Per milestone: `npm run build`, `npm run lint`, `npm test` (root, `shared/`, `functions/`).
- Integration: `firebase emulators:exec` running scripted adventures against MockGemini.
- UI: start `npm run dev` against emulators and drive the app in a browser for each UI milestone.
- Final (user, after console setup): set the secret, `firebase deploy`, play one short live
  adventure and check image cache hits and costs in the console.

## Milestone files

M0-foundations.md, M1-rules-engine.md, M2-orchestrator.md, M3-images.md, M4-characters.md, M5-items.md, M6-combat-scars.md, M7-endings.md, M8-polish.md, M9-music-settings.md — run in order. Each ends with a Handoff section filled in by whoever implements it.
