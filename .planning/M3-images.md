# M3 — images

Read `.planning/README.md` first for decisions, architecture and protocol.

## Scope

**M3 — Image pipeline and scene renderer.** Asset cache, generation trigger, Storage upload,
transparency handling, daily image cap. Client `Scene` component: background layer, sprite layers
at fixed character slots, loading placeholders. *Done when:* tests show identical prompts hit the
cache once, and the scene renders layered mock images.

## Added requirement: orientation and resolution

See "Screens and image sizes" in README. Backgrounds are generated per orientation (portrait for
small screens, landscape for desktop), only for the orientation in use, with the orientation in the
cache key. Output size is capped at the HD (~1K) tier by a single constant; add a test that no
request exceeds it. The `Scene` component is mobile-first and fills the viewport on both a phone in
portrait and a 1080p-or-larger desktop without requesting bigger images.

## Handoff

_Not started._
