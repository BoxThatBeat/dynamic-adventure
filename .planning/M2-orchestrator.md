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

_Not started._
