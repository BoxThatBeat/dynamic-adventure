import type { Preset } from '@adventure/shared'

/** Per-preset gradient behind scenes and thumbnails while images load (or when they can't). */
export const SCENE_TINTS: Record<Preset, string> = {
  fantasy: 'from-emerald-900 via-slate-900 to-amber-950',
  scifi: 'from-cyan-950 via-slate-900 to-orange-950',
  noir: 'from-slate-800 via-slate-950 to-zinc-900',
  horror: 'from-violet-950 via-slate-950 to-stone-900',
}
