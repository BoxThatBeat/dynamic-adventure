/**
 * Cross-fade between two pictures (M6: a room background gaining a scar, a sprite gaining a
 * variant). The old picture stays fully visible until the new one has loaded, then the new one
 * fades in on top; only when the fade is over is the old one dropped. With reduced motion the
 * new picture replaces the old one as soon as it has loaded. Pure: the component feeds events.
 */

export interface Crossfade {
  /** Fully visible picture (underneath while fading). */
  shown: string | null
  /** Picture loading or fading in on top. */
  incoming: string | null
  /** The incoming picture has loaded and is fading in. */
  fading: boolean
}

export const CROSSFADE_IDLE: Crossfade = { shown: null, incoming: null, fading: false }

export type CrossfadeEvent =
  /** The picture that should be shown now (null: none, e.g. a new room still being painted). */
  | { type: 'target'; url: string | null }
  | { type: 'loaded'; url: string }
  /** The fade-in transition finished. */
  | { type: 'done'; url: string }

/** Fade length in ms (CSS uses the same duration). */
export const CROSSFADE_MS = 600

export function crossfade(state: Crossfade, event: CrossfadeEvent, reducedMotion = false): Crossfade {
  switch (event.type) {
    case 'target': {
      if (event.url === null) return CROSSFADE_IDLE
      if (event.url === state.shown) return state.incoming || state.fading ? { shown: state.shown, incoming: null, fading: false } : state
      if (event.url === state.incoming) return state
      return { shown: state.shown, incoming: event.url, fading: false }
    }
    case 'loaded': {
      if (event.url !== state.incoming || state.fading) return state
      if (!state.shown || reducedMotion) return { shown: event.url, incoming: null, fading: false }
      return { ...state, fading: true }
    }
    case 'done': {
      if (event.url !== state.incoming || !state.fading) return state
      return { shown: event.url, incoming: null, fading: false }
    }
  }
}
