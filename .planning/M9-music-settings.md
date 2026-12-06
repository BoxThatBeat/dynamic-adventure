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

_Not started._
