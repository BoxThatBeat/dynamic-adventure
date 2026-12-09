# Find Your Own Adventure

A text adventure that draws itself. You pick a setting (fantasy, sci-fi, noir, horror) and a premise; a Gemini storyteller
runs a three-act story while a deterministic rules engine keeps score: rooms, characters, trust, items, crafting, dice
checks, combat, deaths, quests and the ending. A main quest with one chapter per act (and side quests characters ask
for) is kept in a journal; the storyteller proposes quests, but only the rules engine ticks, completes or fails them. Every room, character and item gets a generated picture, characters talk in speech
bubbles (and, by default, out loud), named characters get their own short theme tune, the world keeps scars of what you
did, and a finished story becomes a storybook: the storyteller retells your adventure, with a picture of every place
you saw between its passages.

- Web app: React 19 + Vite + Tailwind, phone first (portrait and landscape art), installable as a PWA. On a phone the
  scene fills the screen and a Story button slides up a full-screen transcript with the rest (M16); tablets and desktops
  show the scene with the story sheet below or beside it.
- Backend: Firebase Auth (Google), Firestore, Storage, Cloud Functions v2 (Node 22), Hosting.
- Models: Gemini text (storyteller, narrator), Gemini image (pictures and edits), Gemini TTS (voices), Lyria 3 Clip
  (character themes).
- Up to 5 saves per player; the game is fully playable on the local emulators without any API key.

## Contents

1. [Architecture](#architecture)
2. [Local setup](#local-setup)
3. [Playing on the emulators (demo storyteller)](#playing-on-the-emulators-demo-storyteller)
4. [Access control (guest list)](#access-control-guest-list)
5. [Tests](#tests)
6. [Configuration](#configuration)
7. [Costs](#costs)
8. [First deploy checklist](#first-deploy-checklist)
9. [Live smoke test](#live-smoke-test)
10. [Never verified against the real API](#never-verified-against-the-real-api)

## Architecture

```
src/            React client (screens, components, hooks, audio, settings)
shared/         @adventure/shared: zod schemas, Firestore paths, API contract, the rules engine (shared/src/game)
functions/      Cloud Functions package (callables, Gemini wrapper, image and voice pipelines); bundles shared/ with esbuild
tests/rules/    Firestore and Storage security rules tests (emulator)
.planning/      Milestone plans, handoffs and NOTES-FOR-USER.md (decisions, defaults, known gaps)
```

**Clients never write to Firestore or Storage.** Every change goes through a callable function; the security rules only
allow reads of your own adventures (with their pictures, voices, themes and recipes), your own settings doc and the
read-only media of saves from before M17, and only for players on the
[guest list](#access-control-guest-list). A turn works like this:

1. The client calls `takeTurn({ adventureId, expectedTurn, input })`. The server checks the guest list, then the
   per-player rate limit, then
   takes a lock on the adventure (one turn at a time; a lock older than 150 s is treated as abandoned) and counts the
   turn against the daily quota.
2. The orchestrator (`functions/src/game/pipeline.ts`) asks the text model for tool calls (move, spawn, speak, attack,
   give item, scar the room, end the story, ...) in up to 4 rounds. Every proposal is checked and applied by the pure rules
   engine (`shared/src/game/engine.ts`), which owns all numbers and dice. Then the narrator writes the prose.
   Every change to the player's health, max health, gold or a stat is a `player_changed` event naming its cause, shown as
   a notice ("−3 health: the falling beam"); max health and stats grow only through `improve_player` (limits in
   `balance.ts` `GROWTH`), never because an act changed (M12). If the model calls `reject_input` (the input declared an
   outcome, narrated the world or gave orders), the whole turn is void: nothing is saved, the turn and tension do not
   move, the daily turn is refunded and the client shows "Input rejected — please allow the storyteller to direct the
   story." Taps (hotspots, Examine) are never rejected.
3. Everything is committed in one transaction: adventure state, rooms, characters, a new log entry `turns/{n}`. Failed
   model calls save nothing and refund the turn.
4. New pictures are written as `adventures/{id}/assets/{hash}` docs with status `pending`; a Firestore trigger
   (`generateAsset`) generates them, keys sprites out of a chroma background with sharp, and stores WebP files in
   Storage under `media/{ownerUid}/{adventureId}/images/`. Pictures are cached per adventure by a hash of their prompt,
   so the same picture is never paid twice within an adventure (M17: adventures share nothing).
5. The client listens to the adventure, rooms, characters, its assets and the log. When a log entry contains spoken
   lines, the client asks `speakLine` for each one; the server reads the text from the stored log (never from the
   client), synthesises it with the character's voice, stores a small MP3 under `media/{uid}/{adventureId}/voice/`
   (cached in the adventure) and returns its URL.

6. Character themes (M9): when the player first deals with a named, recurring character (talks to, examines, trades with,
   fights; bosses as soon as they appear), the turn's transaction writes an `adventures/{id}/themes/{hash}` doc with status `pending`
   (rule in `shared/src/music.ts`, caps in `functions/src/music/prepare.ts`). The prompt is built around the character
   (M14, `functions/src/music/prompt.ts`): personality, role, mood and stance towards the player pick a feel, and a hash
   of the character picks the lead instrument, tempo, key feel and phrase shape from a wide palette; the preset only adds
   a faint colour. The `generateTheme` trigger asks Lyria for an instrumental clip (Lyria 3 Clip always returns 30 s),
   trims it server-side to a ~3 s sting from its first sound with a short fade-in and a clean fade-out, re-encodes it to a
   64 kbit/s mono MP3 and stores only that at `media/{uid}/{adventureId}/themes/{hash}.mp3`. The hash covers the prompt
   (never the name), the preset's colour and the pipeline version (2 since M14), so a theme is made once per adventure
   and old 30 s themes are never reused. The client plays a character's sting **once**, never looped, when you meet them (again only at the next
   meeting; rules in `src/lib/audio/themePlayer.ts`).

7. Loading (M10, M14): a new scene is shown only once its pictures are decoded and its theme and first voice clip are
   settled (`src/hooks/useSceneGate.ts`, 90 s safety timeout); everything drawn from the adventure (fight controls,
   header, hotbar, journal, the ending) follows the scene on screen, not the live data. A new adventure's loading screen
   shows the title and opening text to read, then a **Start playing** button once the first scene is ready. With
   character voices on, a speech bubble appears when its voice starts (or at once if the clip fails, is refused or takes
   over 6 s).

8. Deploys (M14): `index.html` and the app's routes are served `no-cache`, `assets/*` (hashed file names) for a year as
   immutable. A tab opened before a deploy that asks for a chunk the new deploy no longer has reloads itself once
   (`src/lib/chunkReload.ts`, guarded by a sessionStorage timestamp for 60 s); if that does not help, a "A new version is
   ready" screen offers Reload.

9. Storybook (M15): a finished adventure's **Storybook** button (end screen, finished saves) opens `#/story/<id>`, its
   own lazy chunk. The `getStorybook` callable checks the owner and that the adventure has ended, then makes **one**
   text call: the turn log (budgeted to ~36,000 characters) grouped into one chapter per place in the order you first
   saw them (`shared/src/storybook.ts` `storyVisits`, which also works for old saves without `firstVisits`), retold as
   JSON passages keyed to those chapters (`functions/src/storybook/storybook.ts`). Every visited place appears exactly
   once and in order: a missing or unusable passage is filled from the stored narration, a failed reply is retried once
   with the validation error, and a blocked or empty reply gives a book told entirely from the log. The book is stored
   once at `adventures/{id}/storybook/book` (clients may only read it) and every later request returns it with no model
   call; a transactional claim makes a double tap wait for the first request instead of paying twice. Pictures are
   never generated for it: each chapter shows the place's newest ready background (its final scarred state) in the
   current orientation, else the other orientation's picture whole, else no picture. Daily cap
   `DAILY_STORYBOOK_LIMIT` (5 new books per player; cached reads are free).

10. Media per adventure (M17): pictures, voice clips, themes and crafting recipes live under their adventure (Firestore
   `adventures/{id}/assets|ttsClips|themes|recipes`, Storage `media/{ownerUid}/{adventureId}/images|sources|voice|themes/`)
   and only its owner can read them. `deleteAdventure` deletes everything: it marks the save as being deleted, deletes
   every document under it recursively, deletes every file under its Storage prefix page by page, then the save itself;
   each step can be repeated, so a failed delete is finished by deleting again. Saves from before M17 (no `mediaHome`
   field) still read their old global media (`assets/`, `themes/`, `ttsClips/`, `recipes/` and the `assets/…`,
   `asset-sources/…` files), read-only; deleting them never deletes global media. `npm run legacy-media -- --project
   <id> [--bucket <b>] [--apply]` (dry run by default) removes global media that no remaining save mentions.

11. Art styles and owed characters (M17): the new-adventure screen offers an art style (`shared/src/artStyles.ts`;
   "Default" sends nothing and keeps the preset's look byte for byte). When an owed fight or the owed trader is overdue
   and someone new is needed, the turn first makes one dedicated storyteller call (`functions/src/game/cast.ts`,
   structured JSON, one retry, at most 25 s) that writes that character; if it fails, nothing is staged and the debt
   stays owed. The engine has no stock characters.

Player settings (sound, display, play, optional pictures) live at `users/{uid}/private/settings`, are read by the client
with a listener and written only through the `updateSettings` callable, which validates them with zod (unknown keys
rejected, old docs filled with defaults). The settings screen is at `#/settings` (gear on the saves screen, "All settings"
in the in-game sound panel). Today's remaining allowances come from the read-only `getAllowances` callable. See
`shared/src/settings.ts` for how to add a setting.

## Local setup

Requirements: Node 22+ (24 works), Java 21+ (for the Firestore and Storage emulators), the Firebase CLI
(`npm i -g firebase-tools`, tested with 15.34.1).

```sh
npm install                 # also installs functions/ (postinstall)
npm run emulators           # builds functions, starts auth/firestore/storage/functions/hosting emulators (UI on :4000)
npm run dev:emulators       # in a second terminal: Vite dev server pointed at the emulators (http://localhost:5173)
```

The emulators run under the project id `demo-dynamic-adventure`, so a local run can never touch the real project, and you
need neither a Firebase login nor `.env.local` for it (the committed `.env.emulator` holds dummy values). The sign-in
button opens the Auth emulator's fake Google account picker.

Inside the Functions emulator all Gemini calls go to `MockGemini` (deterministic placeholder art, a beeping "voice" with
one tone per word, a 4–5 s pentatonic tune per theme prompt instead of Lyria, and the demo storyteller below). To try the real API locally, put `GEMINI_API_KEY=...` in
`functions/.secret.local` (gitignored) and start the emulators with `GEMINI_PROVIDER=real npm run emulators`. That costs
money. Without a real key, create `functions/.secret.local` with `GEMINI_API_KEY=unused` to silence a harmless secret warning
(M18: `BYOK_ENCRYPTION_KEY` may stay unset there; the Functions emulator then uses a fixed emulator-only key).

For a client build against the real project, copy `.env.example` to `.env.local` and fill it from Firebase console >
Project settings > Your apps > Web app. `npm run dev` then talks to the real project.

## Playing on the emulators (demo storyteller)

The demo storyteller recognises keywords so every feature can be reached without a model:

| You type | What happens |
|---|---|
| `go north` (any direction), tap an exit | a new room |
| `hello`, `trade` / `buy` | friendly characters answer; a merchant appears |
| reply `thank you` / `you fool` | trust up / down |
| `search`, `take the rope`, `give me something` | items (a roll for search) |
| `use/drink/light/swing/throw <item>` | an item use with a dice card |
| `combine the rope and the hatchet` (or the Combine button) | crafting |
| `attack` | a Shadow Lurker appears; attack again to fight. `challenge`: a Pit Champion ambushes you |
| in a fight: `defend`, `flee`, `talk him down` | combat actions, a check, peace |
| `armour` / `disguise` / `unmask` near a friendly character | appearance change |
| `burn` / `smash` / `flood` | room scar |
| `finish the quest` every turn | works through the main quest (the Old Map, the Mossy Passage, the Silver Key, the Collapsed Hall, the Watchtower), then victory at turn 25 |
| `I sacrifice ...` / `we are too late` / `onward` | bittersweet / tragedy / move on (`onward` also works on the main quest's open steps first) |
| `any work for me?` / `a job` near a friendly character | a side quest: bring them the Lost Satchel (`search` finds it, `give the satchel to ...` hands it over) |
| `attack the traveller` | the Weary Traveller must live: if they fall, the quest is lost (a life, back to the checkpoint) |
| `train` / `practise`, `study` / `meditate`, `dodge drills`, `toughen up` | earned growth (M12): +1 might / wits / agility or +4 max health, when the act still allows one |
| `... and find ...`, `storyteller, ...`, `skip to the ...`, `make me ...` | a rejected input (M12): the toast, nothing saved, no turn used |

Spoken lines play as short beeps (one per word, pitch from the voice name) once you have tapped anything on the page.
`trade` brings Pedlar Quill (a merchant, so he always gets a theme): his short sting starts a second or two later and
plays once; walk away and back to hear it again.

## Access control (guest list)

The game is **invite-only** (since M19), with three levels:

| Level | Who | Gemini key used | How they get it |
|---|---|---|---|
| **Owner-funded** | addresses the owner put on the guest list, or switched to "Plays on my key" on the admin page | the owner's | `npm run allowlist -- add`, or the admin page |
| **Approved** | people the admin approved to play on their own key | **only their own** | ask on the request screen → admin approves |
| **Everyone else** | any Google account | none | may send one access request, nothing more |

Someone who is not let in sees the **request screen** ("Ask to play", showing the account they used): an optional short
note for the owner and **Request access**, then a lasting "Request sent — you'll get in once it's approved" (or
"declined" / "access removed" later), plus **Check again**, **Sign in with a different account** and **Sign out**. They
can call only `getAccess` and `requestAccess`: no game screens, no Firestore listeners, no model call. Approved people
who have not stored a key yet get the **key screen** (paste your own Gemini key, with the "How to create a key" guide);
see [Own Gemini keys](#own-gemini-keys-m18).

**Only owner-funded people touch the owner's key.** There is no global budget and no invite code. The per-player daily
caps (turns, pictures, voice, themes; see [Costs](#costs)) apply to everyone, so the worst case on the owner's key is
"number of owner-funded players × the per-player daily worst case". Approved players cost the owner only Firebase usage.

### How it works

- **One source of truth**: the Firestore collection **`allowlist`**, one document per person, **id = the lower-cased
  email address**. Fields:
  - `funding`: absent or `'owner'` → owner-funded (every entry written before M19 has no `funding`, so it keeps working
    unchanged); `'own'` → approved, plays on their own key; any other value admits nobody.
  - `uid` (optional): ties the entry to one Firebase account. Approvals from the admin page always set it, so if an
    address later belongs to another account, that account does not inherit the approval. Entries made by the script or
    the console have no `uid` and match by address alone.
  - `admin: true`: gives the in-app admin page. Set only by the script; no client and no callable can write it.
  - Only for you: `note`, `name`, `addedAtMs`, `approvedAtMs`, `approvedBy`, `fundingChangedAtMs`, `fundingChangedBy`.
- The match is exact apart from letter case: `Player@Example.com` signs in fine with an entry `player@example.com`. Gmail
  dots and `+tags` are **not** normalised, so `first.last@gmail.com` and `firstlast@gmail.com` are different entries; add
  the address exactly as the person's Google account shows it (lower-cased).
- **Server**: every callable except `getAccess` and `requestAccess` is declared with `playerCallable`, `memberCallable`
  (the two key callables) or `adminCallable` (`functions/src/callables/player.ts`), which run their guard
  (`functions/src/access/allowlist.ts`) before anything else: before input parsing, rate-limit buckets or quota
  counters. Every guard takes the email from the verified ID token and requires `email_verified === true` and a Google
  sign-in (`firebase.sign_in_provider == 'google.com'`). Then:
  - `requirePlayer` (all game callables, `ping`): owner-funded, or approved **and** `byokKeys/{uid}` holds a key with
    status `valid`.
  - `requireMember` (`setGeminiKey`, `removeGeminiKey`): owner-funded or approved, key or not.
  - `requireAdmin` (the four `admin*` callables): an entry with `admin: true`, read afresh on **every** call.
  Otherwise the call fails with `permission-denied` and `details.reason = 'not_invited'` (plus `details.denial`:
  `not_invited`, `key_needed`, `key_invalid`, `email_unverified`, `wrong_provider` or `no_email`), or `'not_admin'` for an
  admin callable. A stranger costs one Firestore read per call and never gets a `users/{uid}` document.
  `functions/src/callables/guard.test.ts` calls every exported callable as a stranger, and
  `functions/test/integration/allowlist.int.test.ts` does it against the emulator with valid input, checking that
  nothing is written and no model is called, so a new callable cannot forget the check.
- **Who pays is decided per model call**, from a fresh read of the entry (`fundingNow` in
  `functions/src/gemini/resolve.ts`): switching someone on the admin page changes the key used from their next model
  call (a call already running finishes on the key it started with).
- The client asks the `getAccess` callable once after sign-in (and on "Check again"); it answers `{ allowed, email,
  reason, via, key, level, admin, request, pendingRequests }` without throwing (`level`: `owner`, `approved` or `none`;
  `request`: the state of their access request; `pendingRequests`: only for the admin, for the menu badge). If any
  callable later answers `not_invited` (you revoked someone while they were playing), the client switches screens.
- **Firestore rules**: every client read (own adventures and their subcollections, own settings, the read-only global
  `assets`, `recipes`, `themes` of old saves) also requires access: `player()` in `firestore.rules` = verified Google
  sign-in, the entry exists, its `uid` (if any) is the caller's, and it is owner-funded, or own-funded with a `valid`
  `byokKeys/{uid}` record. At most two extra document reads per request (per query or listener start). A signed-in user
  may `get` only their own entry; nobody can list or write `allowlist`, `byokKeys`, `accessRequests` or `accessMeta` from
  a client. Storage: `media/{uid}/{adventureId}/…` is readable only by `uid` (never `sources/`); the old files under
  `assets/` stay public-read. Nobody writes Storage from a client.
- Background triggers (`generateAsset`, `generateTheme`) need no check: their documents are only created by the guarded
  callables through the Admin SDK. They pay with `geminiForOwner(adventure owner)`, which applies the same rule (and
  refuses if that person has no access any more).

### Access requests and the admin page (M19)

- **Requests** (`requestAccess`): needs a verified Google sign-in. Stored server-only in `accessRequests/{uid}` (uid,
  email, display name, note, status `pending` / `approved` / `declined` / `revoked`, timestamps, who decided). The note
  is untrusted text: control and invisible characters are removed, it is cut to 300 characters, and it is shown only as
  plain text. One open request per account (asking again while pending changes nothing); after a decline or a revoke,
  a new request only after **7 days**; at most **20 new requests a day** and **50 waiting** for everyone together
  (`MAX_PENDING_ACCESS_REQUESTS`, `DAILY_ACCESS_REQUESTS`, `ACCESS_REQUEST_COOLOFF_MS` in
  `functions/src/config/limits.ts`). When full, the screen says "Lots of people are asking to play right now. Try again
  later."
- **The admin page** (`#/admin`, only for an entry with `admin: true`; everyone else is sent to the saves screen and the
  admin callables refuse them). The user menu shows **Admin** with a badge counting waiting requests.
  - **Requests**: name, email, note, when. **Approve — their own key** (the default, no question), **Approve on my
    key** (asks first and names the cost), **Decline** (asks first).
  - **People with access** (up to 200; requests up to 100, oldest first): who pays, as a switch **"Plays on their own
    key" / "Plays on my key (I pay)"** (switching to your key asks first and names the cost); whether they added a key
    (yes/no only, never key details); when approved or added; today's turns, pictures, voice lines and themes;
    **Revoke access** (asks first). Your own entry and other admins are read-only there, so you cannot lock yourself
    out from the page; manage them with the script.
- **Effects.** Approve: they press "Check again" and get the key screen (own key) or the game (your key). Switch to
  your key: from their next model call; their stored key stays but is unused. Switch back: their own key again, or the
  key screen if they have none. Revoke: one transaction deletes their entry and any stored key and marks their request
  `revoked`; client reads stop at once, callables within the cache window (below). Their adventures stay stored; they
  see "The owner has removed your access…" and may ask again after 7 days.
- **Making yourself admin**: `npm run allowlist -- admin you@example.com --project dynamic-adventure` (adds you as
  owner-funded if you have no entry). `unadmin` takes it away; `list` shows `[ADMIN]`.

### Adding and removing people

The **admin page** handles approvals, who pays and revocation. The script (`scripts/allowlist.mjs`, Admin SDK with
application-default credentials; run `gcloud auth application-default login` once, as an account with access to the
project) does the same from the terminal and is the only way to set the admin flag:

```sh
npm run allowlist -- add player@example.com friend@example.com --note "book club" --project dynamic-adventure  # play on your key
npm run allowlist -- remove player@example.com --project dynamic-adventure   # take access away and delete their stored key
npm run allowlist -- list --project dynamic-adventure                        # who pays for whom, who is admin
npm run allowlist -- admin you@example.com --project dynamic-adventure       # give the admin page
npm run allowlist -- unadmin you@example.com --project dynamic-adventure     # take it away
```

`add` means owner-funded, as before; someone approved to play on their own key is switched to your key. `--project` is
required; the script never guesses (it does not read `.firebaserc` or gcloud's default project). Addresses are trimmed
and lower-cased. With `FIRESTORE_EMULATOR_HOST` set it talks to the emulator instead, e.g.
`FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npm run allowlist -- list --project demo-dynamic-adventure`. In the **Firebase
console** an empty document `allowlist/<address>` still means owner-funded.

**Moving a friend from your key to their own**: on the admin page flip them to "Plays on their own key" (they keep
playing once they add a key; until then they see the key screen). The longer way also works: `npm run allowlist --
remove`, they ask on the request screen, you approve with their own key.

**When changes take effect.** Adding, approving and switching to your key work at once (refusals are never cached):
they press "Check again". Revoking and removing block client reads at once (the rules read the entry on every request)
and callables within about **one minute**: each warm Functions instance caches a "yes" for 60 s
(`ALLOWLIST_CACHE_TTL_MS` in `functions/src/access/allowlist.ts`). Billing never uses the cache: who pays is read afresh
for every model call. Listeners a removed player already has open may keep delivering updates until they reconnect;
their next callable switches them to the request screen, which closes everything.

### Own Gemini keys (M18)

- **Who uses which key.** Every model call (story, cast, crafting, voice, pictures, themes, storybook) gets its provider
  from one resolver, `functions/src/gemini/resolve.ts` (`geminiForPlayer` in callables, `geminiForOwner(ownerUid)` in the
  picture and theme triggers). Owner-funded: the owner's key. Approved (M19: only approved people may store a key): their
  valid stored key, and only it; a failure on it is never retried on the owner's key. **Owner-funded with a stored key:
  the owner's key** (the stored key is kept but unused; Settings says so). The owner key's secret is private to that file; a unit test fails if any
  other source file reads `GEMINI_API_KEY` or builds a `RealGemini`.
- **Storage.** `byokKeys/{uid}` (server-only; rules deny every client read and write): AES-256-GCM ciphertext, random
  12-byte IV, auth tag, the uid as associated data (a record copied to another uid does not decrypt), encrypted with the
  secret `BYOK_ENCRYPTION_KEY` (32 random bytes, base64); plus `last4`, `addedAtMs`, `lastValidatedAtMs`, `status`
  (`valid` / `invalid`) and `problem` (`free_tier`, `billing`, `quota`, `denied` or none). The plaintext is stored
  nowhere and never logged, returned or written into another document; errors from a player's key are redacted before
  they are logged or stored. `byokAttempts/{uid}` counts refused submissions per UTC day (server-only too).
- **Adding a key** (`setGeminiKey`): format check, then one free `models.list` call with the key (never a generation
  call). A refused key ("invalid") and network trouble are told apart; refused keys and malformed input count towards
  `DAILY_KEY_FAILURES` (10 per day), and submissions are rate-limited (`RATE_LIMITS.keySubmit`: 3 at once, then one per
  20 s). Both in `functions/src/config/limits.ts`.
- **Removing it** (`removeGeminiKey`, Settings > Your Gemini key > Remove): deletes the record. Key access is never
  cached, so the next callable and the next rules check refuse them; the client shows the key screen. Their adventures
  stay stored (they are back if they add a key again).
- **When the key fails during play**: refused / deleted → the key is marked `invalid` and the player is sent to the key
  screen ("Google no longer accepts the key you added (••••abcd)"); billing, quota or permission trouble → a specific
  message with a link to the key settings (the turn or daily action is refunded as for any failed call); **free tier**
  (pictures and music answer `429 … limit: 0`) → the story goes on in words, the pictures fail with `problem: free_tier`
  and the scene explains it once per session; further pictures are skipped without asking Google for 30 minutes.
- **Daily caps and rate limits** apply to key players exactly as to invited players (they protect Firebase usage and
  keep a runaway client from spending a player's money).

### On the emulators

Zero setup by default: inside the Functions emulator (`FUNCTIONS_EMULATOR=true`) the player guards are **bypassed** (the
admin guard never is: make yourself admin with the script to see the admin page), and
`getAccess` adds each player who signs in to the emulator's `allowlist` (note "Added automatically by the Functions
emulator") so the Firestore rules, which cannot know they run in an emulator, let them read their games. Deployed
functions always enforce; the switch below is read only inside the emulator.

To test enforcement locally, start the emulators with `EMULATOR_ENFORCE_ALLOWLIST=true npm run emulators`, then add
yourself with the script above (`--project demo-dynamic-adventure` and `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080`) or in the
Emulator UI (http://localhost:4000/firestore). In enforce mode the emulator reads the list on every call (no cache), so
removals show at once. Entries auto-added during an earlier bypass session still count: delete them, or restart the
emulators (data is not persisted). `npm run test:e2e` always runs with enforcement on, and the integration and rules
tests test it directly.

Own keys on the emulators: the mock model checks nothing, so any obviously fake key of the right shape works (e.g.
`AIzaFAKE-local-test-NOTREAL-0000`). Words in the key steer the mock (`functions/src/gemini/mockKeys.ts`): `invalid` is
refused, `netfail` looks like network trouble, `revoked` passes the check and then fails, `freetier` cannot draw
pictures or music, `nobilling` needs billing, `overquota` has spent its quota. Without `BYOK_ENCRYPTION_KEY` in
`functions/.secret.local` the Functions emulator encrypts with a fixed, public, emulator-only key (deployed functions
refuse to run without the real secret).

## Tests

| Command | What it runs | Needs |
|---|---|---|
| `npm test` | client (jsdom) + shared unit/component tests, then the functions unit tests | nothing |
| `npm run lint` | oxlint, warnings fail | nothing |
| `npm run build` | typecheck everything, Vite build, functions bundle | nothing |
| `npm run test:rules` | Firestore and Storage security rules against the emulators | Java |
| `npm run test:integration` | callables, triggers, quotas, per-adventure media and its deletion, recovery, the guest list, `npm run allowlist` and `npm run legacy-media` against the emulators | Java |
| `npm run test:e2e` | Playwright browser tests of the whole app against the emulators (see below) | Java, Chromium |

Integration tests run with `RATE_LIMITS=off` (set in `functions/vitest.integration.config.ts`) except the tests that check
the rate limits themselves. They run outside the Functions emulator, so the guest list is enforced; the older suites admit
every test player through a stand-in lookup (`functions/test/integration/setup.ts`, the token checks still run), and
`allowlist.int.test.ts` uses the real Firestore list: strangers refused by every callable with nothing written, a listed
player plays, removal blocks after the cache expires, and the script works against the emulator.

### Browser end-to-end tests

`npm run test:e2e` drives the real app in headless Chromium, the way a player would, in two Playwright projects: **phone**
(390×844, touch: taps; the M16 phone layout, so the fixtures open the transcript to type and tap the picture to look)
and **desktop** (1920×1080, mouse). It builds the functions, starts the auth, firestore, functions
and storage emulators (demo project) with `firebase emulators:exec`, lets Playwright start the Vite dev server in emulator
mode on port **5391** (never 5173, which `npm run dev` uses; set `E2E_PORT` to change it; the run stops at once with a
clear message if the port is taken), runs the tests and always shuts everything down. It is not part of `npm test`.

```sh
npm run test:e2e                                   # everything, both projects (about 3 minutes)
npm run test:e2e -- --project=desktop              # extra arguments go to Playwright
npm run test:e2e -- e2e/items.spec.ts -g "combine"
npm run test:e2e:headed                            # watch it in a browser window
npm run test:e2e:ui                                # Playwright UI mode
npx playwright show-report                         # HTML report of the last run
```

Failures keep a trace and a screenshot in `test-results/` (`npx playwright show-trace test-results/<test>/trace.zip`);
passing tests keep nothing. Retries are off locally (a failure is a failure) and 1 on CI (`CI` set). Every test signs in
a brand-new emulator user, so tests are independent and can run in parallel (3 workers; `E2E_WORKERS` overrides) or be
re-run against long-running emulators. Specs in `e2e/` (shared helpers in `e2e/fixtures.ts`):

| Spec | Covers |
|---|---|
| `auth.spec.ts` | the sign-in screen gates every route; emulator Google popup sign-in, reload keeps you signed in, sign-out |
| `access.spec.ts` | guest list: a stranger sees only the request screen (their address, no key field, deep links blocked, only `getAccess` called, no Firestore listeners, no `users/{uid}` doc), "Check again" before and after being added, sign out, sign in with a different invited account, an address with capitals gets in, a player removed mid-session is switched to the screen |
| `admin.spec.ts` | M19, two browser contexts (a stranger and the admin): request with a note (shown as plain text on the admin page, survives a reload), the admin badge, approve for their own key, key screen, add a key and play, the admin sees "key: yes" and today's use, switch to "Plays on my key" (cost confirmation) and back, revoke (confirmation): the person is gone from the page, their key deleted, their adventure kept, and they see "removed your access" even on a deep link; decline (persists across reload, no new request yet); `#/admin` for a non-admin shows the saves screen and calls no admin callable (`E2E_SHOTS_DIR=<dir>` keeps screenshots) |
| `saves.spec.ts` | create (preset + premise), thumbnail, rename (cancel and save), resume, delete with confirmation; five saves disable "New adventure" until one is deleted |
| `turns.spec.ts` | typed turn: pending state, log entry, input cleared, "Saved" then "Auto-saved", Enter to send, reload restores log/room/turn, hide/show log; offline banner and recovery; the server rate limit's message and Retry |
| `scene.spec.ts` | background and sprite pictures from Storage; the phone rotated to landscape asks for and shows the landscape picture; speech bubbles from two speakers, Reply (addressee chip, "To …" in the log), dismiss, character card Examine; hidden hotspots via Look and hover (desktop) or tapping the picture (phone) |
| `phone.spec.ts` | M16, phone project only: the scene alone with the Story button; the transcript slides up full screen and closes with its button, Escape and Back without re-mounting the scene; tap the picture to look and again to stop; a highlight puts its words in the input without sending, marked used when sent unedited and not when edited; Reply opens the transcript with the input focused; the "someone arrived" / "somewhere new" / "a fight" cue; a fight with the enemy on the scene and the controls in the transcript; draft, scroll and sound kept across close and open; landscape, a 360×640 phone, a simulated keyboard, and a tablet keeping the standard layout (`E2E_SHOTS_DIR=<dir>` keeps screenshots) |
| `items.spec.ts` | pick up, inspect (item panel), use on the hidden lever with a dice card, combine two items, drop with Keep/Drop confirmation, state after reload |
| `loading.spec.ts` | M10/M14: an in-page probe checks nothing appears before its scene is whole: the opening text on the loading screen and Start playing, a new room, a character arriving, a fight (controls only with the enemy drawn), a speech bubble no earlier than its voice |
| `combat.spec.ts` | a fight: Defend, drink the tonic, Attack until victory, take the loot; dying to the Pit Champion, "You fell", Get up, not shown again after reload; a burnt room and an armoured character still look that way after leaving, returning and reloading |
| `objectives.spec.ts` | the main quest shown once after the loading screen, the journal (open/close, ticks, warning, focus back), a quest toast, a quest item without Drop/Combine, one player health bar in and out of a fight, no tension display; losing the main quest: "The quest is lost", a life spent, then the defeat ending "Your quest was lost for good." (`E2E_SHOTS_DIR=<dir>` keeps screenshots of the journal and the HUD) |
| `player.spec.ts` | M12: the name field and its dice on the new-adventure screen, a typed name used in the game; gold and lives left of the health bar, Look / Journal / You together; the player view (every number with its explanation); a rejected input (exact toast, no entry, text kept); earned growth (violet toast, notice, new value); buying names price and seller (`E2E_SHOTS_DIR=<dir>` keeps screenshots of the header and the player view) |
| `ending.spec.ts` | play to the victory ending, end screen with stats and the completed quests, storybook from the end screen (title page, hero, Victory, one chapter per visited place in order with its picture and alt text, first picture decoded, frames keep their size while scrolling, stored at `storybook/book`), read-only finished story, Finished badge, View ending, storybook again from the saves screen |
| `audio.spec.ts` | voices: clip made (`speakLine`) and played after the first gesture, bubble play/stop, the off switch stops requests; themes: a short sting on meeting Pedlar Quill, played once (never looped, under 3.5 s, not repeated in the same meeting), again on the next meeting, off switch, nothing before the first tap after a reload, pause in the background |
| `settings.spec.ts` | every setting saved to the account (checked after a reload with local storage cleared) and its effect in the game: text size, reduced motion, panel opacity, dice, no tension switch (M11), outlined hotspots, drop without asking, default world, no redraw with room/character changes off, volumes, mute, narration, background pause; Reset to defaults |

A test also fails on any uncaught page error or unexpected console error.

**What they prove, and what not.** The emulators run `MockGemini` with the deterministic demo storyteller, placeholder
pictures, beeping voices and short mock tunes, so these tests catch UI and flow regressions (screens, controls, state
on the server, pictures and sounds arriving) but say nothing about the real models' behaviour, story quality or the real
image/voice/music output. Headless Chromium is silent: sound is checked through `HTMLMediaElement.play()` calls, `ended`
events, `speakLine` calls and the audio engine's state (`window.__fyoaThemes`, emulator builds only).

**Rate limits.** The demo storyteller answers in about a second, far faster than a person, so the per-player burst limits
would trip during scripted play. `npm run test:e2e` sets `EMULATOR_RATE_LIMIT_BURST=1000`, which is read only inside the
Functions emulator (`FUNCTIONS_EMULATOR=true`, `functions/src/game/rateLimit.ts` `effectiveRule`) and only raises the burst
size; refill rates stay as in production, and deployed functions never see it. The rate-limit test empties a bucket in the
Firestore emulator to get the real refusal. To run Playwright against emulators you started yourself, start them with
`EMULATOR_RATE_LIMIT_BURST=1000 npm run emulators` and run `npx playwright test` (it still starts its own Vite on 5391).

**Guest list.** `npm run test:e2e` also sets `EMULATOR_ENFORCE_ALLOWLIST=true` (read only inside the Functions
emulator), so the suite runs with the allowlist enforced as in production. `Game.signIn()` in `e2e/fixtures.ts` writes
`allowlist/{email}` into the Firestore emulator before each brand-new player signs in; the guest-list tests sign in
without it. When running Playwright against emulators you started yourself, start them with
`EMULATOR_ENFORCE_ALLOWLIST=true EMULATOR_RATE_LIMIT_BURST=1000 npm run emulators` (without the first variable the suite
still passes, except the guest-list tests).

**Chromium and NixOS.** Chromium only. On an ordinary machine or CI run `npx playwright install chromium` once (add
`--with-deps` on a fresh Linux box). Playwright's downloaded browsers usually do not run on NixOS, so there the config uses
the first `chromium` (or `chromium-browser` / `google-chrome-stable` / `google-chrome`) on `PATH` (e.g. from
home-manager). Anywhere, `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/path/to/chromium` picks the browser explicitly
(`e2e/env.ts`).

## Configuration

All tunables are constants in code, each with a comment. Change them there and redeploy.

| What | Where | Default |
|---|---|---|
| Model ids | `functions/src/config/models.ts` `MODELS` | text `gemini-3.8-flash`, cheap text `gemini-3.5-flash-lite`, image/edit `gemini-nano-banana-2.1`, TTS `gemini-3.8-flash-lite-tts` |
| Gemini REST API version | `models.ts` `GEMINI_API_VERSION` | `v1beta` (the SDK's default `v1` has no TTS voice fields and no Interactions API) |
| Thinking level of the story model | `models.ts` `THINKING_LEVELS` | `low` for `gemini-3.8-flash` (the API default took minutes per call in the smoke test) |
| Text fallback when the story model is overloaded or slow | `models.ts` `TEXT_FALLBACKS`, `PRIMARY_TEXT_PATIENCE_MS`, `PRIMARY_TEXT_COOLDOWN_MS` | `gemini-3.8-flash` → `gemini-3.5-flash-lite` after 40 s or a 503/429; then straight to the fallback for 5 min per instance |
| Retries of transient API errors | `functions/src/gemini/real.ts` `RETRY_DELAYS_MS` | 503/500/504/short 429: after 1.5 s and 4 s; a spent daily quota is not retried |
| Model time per turn / new adventure | `limits.ts` `STORY_MODEL_BUDGET_MS`, `NARRATOR_RESERVE_MS` | 100 s (inside the 120 s function timeout), 20 s of it kept for the narrator |
| Image size cap | `models.ts` `MAX_IMAGE_SIZE` | `1K` (2K/4K never requested) |
| Narrator voices per preset | `models.ts` `NARRATOR_VOICES` | fantasy Sadaltager, sci-fi Iapetus, noir Algenib, horror Enceladus |
| Daily story turns per player | `functions/src/config/limits.ts` `DAILY_TURN_LIMIT` | 300 (UTC day; failed turns refunded; combat buttons and drops free) |
| Daily image generations per player | `limits.ts` `DAILY_IMAGE_LIMIT` | 100 (cache misses only; one long adventure ≈ 80) |
| Daily voice units per player | `limits.ts` `DAILY_TTS_LIMIT`, `TTS_CHARS_PER_UNIT` | 300 units; a line is 1 unit, narration 1 per started 500 chars; cache hits free |
| New storybooks per player per day (M15) | `limits.ts` `DAILY_STORYBOOK_LIMIT` | 5 (a stored book is free to reopen; a failed call is refunded) |
| Storybook input budget and timing (M15) | `limits.ts` `STORYBOOK_*` | ~36,000 characters of log, 12,000 output tokens, 150 s claim, a second request waits up to 100 s |
| Short-window rate limits | `limits.ts` `RATE_LIMITS` | e.g. turns: 5 at once then 1 per 3 s; see the file |
| Turn lock timeout, function timeouts | `limits.ts` `TURN_LOCK_TTL_MS`, `LLM_CALLABLE_TIMEOUT_SECONDS` | 150 s, 120 s |
| Asset retries | `limits.ts` `MAX_ASSET_ATTEMPTS`, `ASSET_RETRY_COOLDOWN_MS`, `ASSET_CLAIM_TTL_MS` | 3 attempts, 6 h cooldown, 6 min stuck claim |
| Game balance (HP, pacing, deaths, caps on scars/variants) | `shared/src/game/balance.ts` | see `.planning/NOTES-FOR-USER.md` |
| Quests (steps per chapter, side-quest cap, debt deadlines, stall and rush) | `balance.ts` `PRIMARY_GATES_PER_ACT`, `SECONDARY_GATES`, `MAX_ACTIVE_SECONDARIES`, `DEBT`, `STALL`, `RUSH` | up to 3 steps per act, 1–2 per side quest, 3 open side quests; see `.planning/NOTES-FOR-USER.md` (M11, M13) |
| Story length and places (M13) | `balance.ts` `PACING`, `ROOMS`, `rulesFor` | 50–80 turns (forced end at 90); at least 5 new places in each of acts 1 and 2; saves from before M13 keep `LEGACY_PACING` (25–45 turns) |
| Fights and trader (M13) | `balance.ts` `ENCOUNTERS`, `TRADER`; `shared/src/game/debts.ts` | fights owed 2 / 3 / 1 per act, a trader by turn 8; the engine stages them when overdue |
| Hotspots per room (M13) | `balance.ts` `MAX_HOTSPOTS_PER_ROOM`, `HOTSPOT_SIDE_MARGIN`, `HOTSPOT_GAP` | 3–5 asked for, at most 5; kept apart and within x 0.1–0.9 |
| Earned growth (M12, M13) | `balance.ts` `GROWTH` | growths per act 2 / 3 / 2, at least 6 turns apart; +1 might/agility/wits (caps 2 / 3 / 4 by act) or +4 max health (caps 24 / 30 / 34) |
| Player name (M12) | `balance.ts` `PLAYER_NAME_MAX`, `shared/src/api.ts` `MAX_PLAYER_NAME_INPUT`, `shared/src/game/names.ts` `PLAYER_NAMES` | 24 characters kept (60 accepted before cleaning); 12–14 built-in names per preset |
| Saves per player | `shared/src/config.ts` `MAX_SAVES` | 5 |
| Guest list cache (how long a removed player may still call functions) | `functions/src/access/allowlist.ts` `ALLOWLIST_CACHE_TTL_MS` | 60 s per warm instance; refusals never cached |
| Functions region, max instances | `shared/src/config.ts` `FUNCTIONS_REGION`, `functions/src/globalOptions.ts` | `northamerica-northeast1` (must match the Firestore database region), 10 |
| Music model, stored bitrate | `models.ts` `MODELS.music`, `MUSIC_OUTPUT` | `lyria-3-clip-preview`, 64 kbit/s mono MP3 (≈ 240 kB per 30 s) |
| New themes per player per day | `limits.ts` `DAILY_MUSIC_LIMIT` | 10 (cache hits free) |
| New themes per adventure | `limits.ts` `MAX_THEMES_PER_ADVENTURE` | 8 |
| Theme retries | `limits.ts` `MAX_THEME_ATTEMPTS`, `THEME_RETRY_COOLDOWN_MS`, `THEME_CLAIM_TTL_MS` | 3 attempts, 6 h cooldown, 6 min stuck claim |
| Who gets a theme | `shared/src/music.ts` `themeEligibility`, `GENERIC_NAME_WORDS` | bosses, merchants; named npcs/allies; named enemies who talked |
| Music style per preset | `functions/src/game/prompts.ts` `musicStyle` | folk-orchestral, retro synth, 1940s noir jazz, eerie chamber |
| Theme playback (once, fades, ducking, priority) | `src/lib/audio/themePlayer.ts` constants | once per meeting, never looped (M14), 60 ms fade-in, 0.4 s fade at the end, cut off at 3.6 s, voices duck music to 30 % |
| Theme length and trim | `functions/src/config/models.ts` `MUSIC_OUTPUT` | 3 s from the first sound, 12 ms fade-in, 0.7 s fade-out, 64 kbit/s mono |
| Default player settings | `shared/src/settings.ts` `DEFAULT_SETTINGS` | themes on (50 %), character voices on, narration off, not muted, pause in background, everything else as before M9 |
| Hosting headers / CSP | `firebase.json` | see [CSP](#content-security-policy) |

`GEMINI_PROVIDER=mock|real` overrides the provider choice (default: mock in the emulator, real when deployed).
`RATE_LIMITS=off` disables the short-window limits (tests only). Emulator-only (read only when `FUNCTIONS_EMULATOR=true`):
`EMULATOR_RATE_LIMIT_BURST` and `EMULATOR_ENFORCE_ALLOWLIST` (see [Access control](#on-the-emulators)).

### How a character's voice is chosen

When the rules engine spawns a character it calls `pickVoice` (`shared/src/game/voices.ts`) once and stores the result in
the character's `voice.ttsVoice`; it never changes afterwards. From the character's voice description (as the storyteller
wrote it, e.g. "low gravelly man's voice, slow"), personality, description, species and sprite prompt:

1. **Pitch**: count low-voice words (he, man, king, father, monk, deep, bass, ...) against high-voice words (she, woman,
   queen, mother, witch, soprano, ...) in the voice description (counts double), the description, species, sprite prompt
   and personality. The pool becomes the Gemini voices tagged low, or those tagged high; a tie keeps all 30.
2. **Fit**: each voice has keyword lists from the docs' tone words ("Firm", "Breathy", "Gravelly", ...); matches in the
   voice description count 3, personality 2, other text 1. The best score wins.
3. **Tie-break**: a stable hash of the character's name, so the same character always gets the same voice.

The delivery style sent with each line is the character's voice description plus the line's emotion. The narration voice
(off by default) is fixed per preset. The low/high tags come from the Chirp 3 HD voice list; Gemini's docs do not state
pitch, so check a few by ear at the live smoke test and fix the tags in `voices.ts` if needed.

### Content Security Policy

`firebase.json` enforces a minimal CSP (`object-src 'none'; base-uri 'self'; frame-ancestors 'none'`) and sends the full
policy (scripts self, Firebase/Google endpoints, images and media from Storage) as `Content-Security-Policy-Report-Only`.
After the first deploy, open the site with the browser console open, play a turn, sign out and in; if no CSP reports show up,
rename the report-only header to `Content-Security-Policy`.

## Costs

List prices from https://aistudio.google.com/docs/pricing, checked 2026-12-06. Nothing here was measured on a real bill.

| Item | Cost |
|---|---|
| Generated picture (1K, Nano Banana 2.1, ~1120 output tokens) | ~$0.034 |
| Picture edit (scar, wound, armour, new look; adds the input image) | ~$0.035 |
| Spoken line (Flash-Lite TTS, 25 audio tokens/s at $6.00/1M until 2026-12-31) | typical 3–6 s line $0.0005–0.001; 10 s ≈ $0.0015 |
| Spoken line from 2027-01-01 ($12.00/1M audio tokens) | double: 10 s ≈ $0.003 |
| Character theme (Lyria 3 Clip, one 30 s clip per request, trimmed to 3 s before storing) | $0.04; **no free tier** |
| Storybook (M15, one `gemini-3.8-flash` call, ~10–15k input and ~3–5k output tokens incl. thinking, at $0.75 / $3.75 per 1M until 2026-12-31) | ~$0.02–0.03; ~$0.05 from 2027 ($1.50 / $7.50 per 1M); no pictures |
| Reopening a storybook | free (stored) |
| Cached picture, line or theme (already made **in this adventure**; M17: adventures share nothing) | free |
| Owed foe or trader written by the storyteller (M17, one `gemini-3.8-flash` call, ~2k in / ~0.5–1k out tokens) | ~$0.003–0.005; ~7 per long adventure ≈ $0.03 |

- A new adventure usually needs 3–6 pictures; each new room adds 1, each drawn scar or new look 1 (scars twice if you
  play the room in both orientations). Caps per adventure: 12 drawn scars, 16 drawn appearance changes.
- **Per adventure (M13, M17; estimated, not billed)**: a long adventure (50–80 turns, 12–16 places) makes about 80 new
  pictures (≈ 16 backgrounds, 20 characters, 28 item icons, 3 scars, 12 looks) ≈ $2.75; a heavy one about 105 ≈ $3.60.
  Since M17 there are **no cross-adventure cache hits**: every adventure pays for all of its own pictures, voice clips
  and themes, and the owed foes and trader are written for each story (before M17 they were stock characters, mostly
  cache hits; then about 72 ≈ $2.45). Before M13 it was about 36 ≈ $1.22.
- **Worst case per player per day**: pictures 100 × $0.034–0.035 ≈ $3.50; voices 300 units, worst unit ≈ 500 characters ≈ 30 s
  ≈ $0.0045, so ≈ $1.35 (≈ $2.70 from 2027), typically far less because most lines are short and repeated lines are cached;
  text turns 300 × the text model price (not estimated here; see the pricing page for `gemini-3.8-flash`); storybooks
  5 × ~$0.03 ≈ $0.15 (worst case with a retry ≈ $0.25; double from 2027).
- **Themes**: at most 8 new themes per adventure ($0.32) and 10 per player per day ($0.40). Since M17 a theme is never
  shared between adventures. Players who switch themes off cost nothing: the server then requests none.
- Players can switch off wounded looks, room changes and character changes in Settings; those edits are then told in text
  and never drawn (the server enforces it), which only lowers the picture cost.
- Text and TTS models have a free tier; image and music models do not.
- Players with their **own Gemini key** (M18) pay these model costs on their Google account; the owner pays only their
  Firebase usage. The key screen quotes roughly $2.75–$3.60 per long adventure (the pictures) plus a little for text,
  voices and themes.
- These are **per invited player**. There is no global budget: the [guest list](#access-control-guest-list) is what keeps
  strangers out, so the daily worst case is the number of people on it times the figures above.

## First deploy checklist

Do these in order. Nothing in this list has been run by the build agent; it only ran local emulators.

1. **Firebase project** `dynamic-adventure` (already in `.firebaserc`) on the **Blaze** plan (Functions with secrets
   need it).
2. In the Firebase console:
   - Authentication > Sign-in method: enable **Google**. Under Settings > Authorized domains, check that
     `dynamic-adventure.web.app` and `dynamic-adventure.firebaseapp.com` (and any custom domain) are listed.
   - Firestore: create the database (production mode, the region must match `FUNCTIONS_REGION`, because Firestore triggers only run in the database region; this project uses `northamerica-northeast1`).
   - Storage: create the default bucket (`dynamic-adventure.firebasestorage.app`).
   - Project settings > Your apps: add a **Web app**, copy its config into `.env.local` (from `.env.example`).
3. Gemini API key from https://aistudio.google.com/apikey with billing enabled (pictures and music have no free tier).
   On a Free-tier key every picture and theme fails with `429 ... limit: 0 ... Free Tier` and the story model is
   deprioritised (503 "high demand", minutes per call); that is what the stored key did until billing was turned on for
   it on 2026-12-06. Check that AI Studio > Projects shows **Tier 1** or higher for the key's project.
   Then:
   ```sh
   firebase login
   firebase use dynamic-adventure
   firebase functions:secrets:set GEMINI_API_KEY      # paste the key; it never goes into the repo or the client
   ```
   **M18, required**: the encryption key for players' own Gemini keys (32 random bytes, base64; never printed, never in the
   repo). Set it once and keep it: changing it makes every stored player key undecryptable (those players are asked
   for their key again).
   ```sh
   openssl rand -base64 32 | tr -d '\n' | firebase functions:secrets:set BYOK_ENCRYPTION_KEY --data-file=-
   ```
4. Storage CORS: **no longer required** since M15 removed the postcard (the only code that drew pictures onto a canvas;
   the storybook uses plain `<img>`, audio uses plain media elements). `cors.json` is kept and is harmless; it was
   already applied to the live bucket. Only if a future feature reads Storage files from script again:
   ```sh
   gcloud storage buckets update gs://dynamic-adventure.firebasestorage.app --cors-file=cors.json
   ```
5. **Budget alert**: Google Cloud console > Billing > Budgets & alerts: a monthly budget (e.g. $20) with email alerts at
   50/90/100 %. Budgets alert; they do not stop spending. The daily per-player caps above are the hard limits.
6. **Add your own email to the guest list BEFORE deploying (or right after), or you will lock yourself out**: after the
   deploy nobody, you included, can play until their address is in `allowlist`. Firestore must exist (step 2). Either in
   the console (Firestore > Start collection `allowlist` > Document ID = your Google address in lower case, no fields) or:
   ```sh
   gcloud auth application-default login
   npm run allowlist -- add you@example.com --note "owner" --project dynamic-adventure
   ```
   M19: make yourself **admin** (the in-app admin page) with
   `npm run allowlist -- admin you@example.com --project dynamic-adventure` (works before or after the deploy; it keeps
   your entry owner-funded).
   Add the friends you want to invite the same way (see [Access control](#access-control-guest-list)). The guest list is
   the only thing that keeps strangers with a Google account from spending your money; there is no global budget.
7. Deploy everything (rules, indexes, functions, hosting; the predeploy steps build the web app and the functions bundle):
   ```sh
   npm run build && npm test && npm run test:rules
   firebase deploy
   ```
   On the first deploy the CLI enables the needed APIs (Cloud Functions, Cloud Build, Artifact Registry, Eventarc,
   Secret Manager) and may ask to set an image cleanup policy for Artifact Registry: accept (1 day is fine).
   `firestore.indexes.json` has no composite indexes (the queries use single-field indexes only).
   M9 adds the trigger `generateTheme` (on `themes/{id}`), the callable `getAllowances` and a rules block for `themes`
   (signed-in read, no client writes); all are part of the same `firebase deploy`. Lyria uses the same `GEMINI_API_KEY`;
   check in AI Studio that `lyria-3-clip-preview` is available for the key's project (preview models can have tighter
   rate limits, shown only in the dashboard).
   M15 adds the callable `getStorybook` (Cloud Run service `getstorybook`) and removes nothing else; the rules file only
   changed a comment (`storybook/book` is covered by the existing subcollection rule). A callable needs the public
   invoker binding: if the storybook fails with an HTML "403 Forbidden" (see `.planning/NOTES-FOR-USER.md`, "First
   deploy"), run
   ```sh
   gcloud run services add-iam-policy-binding getstorybook --region northamerica-northeast1 --member=allUsers --role=roles/run.invoker
   ```
   M17 moves the triggers: `generateAsset` now listens on `adventures/{adventureId}/assets/{assetId}` and
   `generateTheme` on `adventures/{adventureId}/themes/{themeId}`, and the Firestore and Storage rules change (owner-only
   media under the adventure and `media/{uid}/{adventureId}/`). Deploy while nobody is playing. If the deploy refuses to
   change a trigger's path (not verified), run
   `firebase functions:delete generateAsset generateTheme --region northamerica-northeast1` and deploy again. The deploy
   changes no data; cleaning the old global media is a separate, optional step (`npm run legacy-media`, dry run first;
   see `.planning/NOTES-FOR-USER.md` "M17").
   M18 adds the callables `setGeminiKey` and `removeGeminiKey` (Cloud Run services `setgeminikey` and
   `removegeminikey`), gives the model-calling functions the secret `BYOK_ENCRYPTION_KEY`, and changes the Firestore
   rules (`byokKeys`, `byokAttempts`, and `player()` admitting key players). Set the secret first (step 3), then deploy.
   If the key screen's "Use my key" fails with an HTML 403, add the public invoker binding:
   ```sh
   for s in setgeminikey removegeminikey; do gcloud run services add-iam-policy-binding $s --region northamerica-northeast1 --member=allUsers --role=roles/run.invoker; done
   ```
   M19 adds the callables `requestAccess`, `adminListAccess`, `adminDecideRequest`, `adminSetFunding` and
   `adminRevokeAccess` and changes the Firestore rules (`player()`, `accessRequests`, `accessMeta`). No data migration:
   existing entries stay owner-funded. If "Request access" or the admin page fails with an HTML 403:
   ```sh
   for s in requestaccess adminlistaccess admindeciderequest adminsetfunding adminrevokeaccess; do gcloud run services add-iam-policy-binding $s --region northamerica-northeast1 --member=allUsers --role=roles/run.invoker; done
   ```
   To move a friend who is on your key to their own key: admin page > their card > "Plays on their own key".
8. Optional, **App Check** (not built in): it would make it harder for scripts outside the web app to call the
   functions. To add it: register the web app with reCAPTCHA Enterprise in the console's App Check page, call
   `initializeAppCheck` in `src/firebase.ts`, and set `enforceAppCheck: true` on the callables (in
   `functions/src/callables/player.ts` for all player callables at once). Every callable already requires sign-in, the
   guest list (except `getAccess` and `requestAccess`, which cost only Firestore reads), a per-player rate limit and daily caps, so this is defence in depth, not a must.
9. Optional: promote the report-only CSP (see above) and, on Safari with strict tracking prevention, set
   `VITE_FIREBASE_AUTH_DOMAIN` to the Hosting domain so sign-in redirects stay first-party.
10. Run the [live smoke test](#live-smoke-test).

Non-mutating validation that was done locally: `firebase.json` validates against the firebase-tools 15.34.1 schema, both
predeploy builds succeed, the rules compile and pass their tests in the emulator. `firebase deploy --dry-run` needs a real
project (it calls the Service Usage API), so it was only run against the non-existent demo project, where it stops at that
call.

## Live smoke test

About 20 minutes, under a dollar. Keep the Functions logs open (`firebase functions:log` or the console) and look for
errors after each step.

1. Open `https://dynamic-adventure.web.app` on a phone and on a desktop. Sign in with Google (if the popup is blocked the
   app falls back to a redirect). You must be on the guest list (deploy checklist step 6). Also sign in once with a Google
   account that is **not** on the list: you should see "Ask to play" and nothing else; press Request access, open
   Admin (badge 1) in your own session, approve it with their own key, press "Check again": the key screen. Then revoke it
   on the admin page.
2. Start a fantasy adventure with a short premise. Expect the opening room text within ~20 s and the room picture within
   ~30 s. **Checks the JSON-mode setup call and image generation.**
3. Type a few turns: go somewhere, talk to someone ("hello"), search. **Checks function-calling rounds**, speech bubbles,
   hotspot positions on the picture, and character sprites (are the chroma edges clean?).
4. Tap the screen once, then listen when a character speaks. **Checks TTS**: does the voice fit the character, is the
   style followed, does the next line follow without a gap? Open the speaker menu and turn voices off and on.
5. Talk to a named character (a merchant or anyone with a real name). Within ~30 s their theme should play once, a
   sting of about 3 s that starts at once and fades cleanly (M14). Walk away and come back: it plays again. Two
   different characters should sound clearly different. **Checks Lyria** (request
   shape, MP3 decode and re-encode): look for `adventures/{id}/themes/{themeId}` turning `ready` in Firestore and `generateTheme` errors in the
   logs. Listen: instrumental, no vocals, fits the preset?
6. Pick up an item, use it on a hotspot, combine two items. Start a fight and finish it. Burn something (room scar).
   Then open Settings (gear on the saves screen, or the speaker menu > All settings), switch off "Room changes", burn
   something else: the story says what changed and no new picture is drawn. Check the allowances list, then
   "Reset to defaults".
7. Rotate the phone once (other orientation picture), reload the page (state survives), check the saves screen
   thumbnail.
8. Play to an ending and open the **Storybook**: one calm loading screen (up to about a minute), then a title page and
   one chapter per place you visited, in order, each with its picture (the scarred one where you left a scar). Read the
   prose: in the story's voice, uses your name, no numbers or game terms? Go back and open it again from the saves list:
   it opens at once (stored; check `adventures/{id}/storybook/book` in Firestore, `source: "model"`).
9. Check the Firestore console: the adventure's `ttsClips`, `assets` and `themes` subcollection docs are `ready` (M17: under `adventures/{id}/`); deleting the test adventure leaves nothing under it or under `media/{uid}/{id}/` in Storage; `users/{uid}` shows quota counts.
   Check the bill in a day.

## Never verified against the real API

The game was built against `MockGemini` and the emulators. On **2026-12-06** a real-model smoke test ran the real
provider: provider-level scripts and three browser drives on the emulators with `GEMINI_PROVIDER=real`, the last one on a
billed key. Details and timings: `.planning/NOTES-FOR-USER.md`, "Real-model smoke test".

**Verified live (2026-12-06)**, after fixes:

- Model ids: all five exist (`v1beta` ListModels). The SDK must talk to `v1beta` (`GEMINI_API_VERSION`).
- **JSON-mode setup**: the schema is accepted once value bounds are left out (`simplifyJsonSchema`); the reply passes
  zod; good three-act outlines, hotspots inside the portrait band, modest starting items. About 15 s on
  `gemini-3.8-flash`.
- **Function calling**: all 23 tool declarations accepted; multi-round turns with call ids and thought signatures echoed
  back; sensible tool use (create_room + move, spawn_character + speak, skill_check, use_item with item tags, item on a
  hotspot, attack and a fight, update_character_memory). Narrator, memory summaries and crafting (JSON, including a
  refusal) work. With low thinking, whole turns take 7–22 s on `gemini-3.8-flash`; a fallback model takes over when
  it is overloaded.
- **Pictures**: backgrounds in both orientations, character sprites, item icons, a scar edit and a wounded-variant
  edit, 11–15 s each, JPEG at the documented 1K sizes. Chroma keying of real sprites and icons is clean (no visible
  fringe, a handful of leftover key-colour pixels out of about 120,000). Edits keep the scene and the character
  unchanged apart from the requested change. In the browser: real backgrounds, sprites, speech bubbles, hotspots and
  hotbar icons at 390×844.
- **TTS**: request shape (`speechConfig` + `speechMetadata.style`), 24 kHz mono 16-bit WAV, WAV → MP3, about 2 s per
  line, lines read word for word with the style audible (checked by transcription, not by ear), played through
  `speakLine` in the browser.
- **Lyria**: one clip in 11 s, 30 s stereo MP3 that decodes cleanly, through the documented response mapping; a
  listening model heard no vocals.

**Still unverified**:

- **Hotspot placement** is only roughly right: the model places hotspots without seeing the picture, so some sit on
  the matching object and some on empty wall; the other orientation is a computed guess. Item hotspots added during
  play are not in the already-painted background.
- **Cost per picture**: usage showed more output and thinking tokens than the pricing page's 1120 per 1K picture;
  check the first bill. In the emulator a new adventure's background and four icons took about 70 s to all appear
  (about one picture's time each, so they ran one after another); check in production whether they run in parallel.
- Themes by ear (M14: the 3 s sting is cut from Lyria's 30 s clip at its first sound; check it starts on a musical
  phrase and the fade is clean), voices by ear (the low/high pitch tags in
  `shared/src/game/voices.ts`), preview rate limits for Lyria, and the Interactions API storing requests server-side by
  default. The Gemini API terms say users must be 18+ and apps must not be directed at under-18s; that applies to the
  whole game.
- Story pacing across all three acts and the epilogues (only 7 turns of one adventure were played on the billed key).
- Safety blocks: no blocked response was seen; a blocked orchestrator call fails the turn (refunded, Retry), a blocked
  narrator falls back to the event summaries.
- The phone layout (M16) on real phones: the transcript above the iOS keyboard, the pull-down to close, notch and
  home-bar padding, Android Back, VoiceOver/TalkBack in the transcript dialog.
- Theme playback on real phones: autoplay after the first tap, pausing in the background (tested only by faking
  `visibilityState` in headless Chromium, where audio is silent), ducking under voices by ear.
- The storybook with the real model (M15): prose quality, the JSON reply passing on the first try, length and time
  per call (only the demo storyteller wrote books). Hosting headers on the real CDN.

More decisions, defaults and known gaps: `.planning/NOTES-FOR-USER.md`.
