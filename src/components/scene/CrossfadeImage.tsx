import { useEffect, useReducer, type ReactNode } from 'react'
import { CROSSFADE_IDLE, CROSSFADE_MS, crossfade, type Crossfade, type CrossfadeEvent } from '../../lib/crossfade'
import { usePrefersReducedMotion } from '../../lib/motion'
import { isDecoded } from '../../lib/preload'

interface Props {
  url: string | null
  /** Classes for every <img> layer (position, fit, filters). */
  className: string
  /** Rendered while nothing has loaded yet (e.g. the silhouette of a sprite that could not be drawn). */
  placeholder?: ReactNode
}

/**
 * An image that cross-fades to a new `url` (see lib/crossfade.ts): the previous picture stays
 * until the new one has loaded and faded in, so a scar or a sprite variant never makes the
 * scene flash or a character vanish. Respects prefers-reduced-motion (instant swap on load).
 * Layers are keyed by url, so the picture that finished fading in keeps its element.
 */
export function CrossfadeImage({ url, className, placeholder = null }: Props) {
  const reduced = usePrefersReducedMotion()
  // The reduced-motion choice travels with each event (the reducer stays pure).
  // A picture the scene gate already decoded is on screen from the first frame (M10).
  const [state, dispatch] = useReducer(
    (s: Crossfade, e: CrossfadeEvent & { reduced?: boolean }) => crossfade(s, e, !!e.reduced),
    url,
    (u): Crossfade => (u && isDecoded(u) ? { shown: u, incoming: null, fading: false } : CROSSFADE_IDLE),
  )

  useEffect(() => dispatch({ type: 'target', url, decoded: isDecoded(url) }), [url])
  // transitionend is not guaranteed (hidden tab, reduced motion): finish the fade on a timer too.
  useEffect(() => {
    if (!state.fading || !state.incoming) return
    const done = state.incoming
    const t = setTimeout(() => dispatch({ type: 'done', url: done }), CROSSFADE_MS + 100)
    return () => clearTimeout(t)
  }, [state.fading, state.incoming])

  const layers = [state.shown, state.incoming].filter((u): u is string => !!u)
  const nothingVisible = !state.shown && !state.fading
  return (
    <>
      {nothingVisible && placeholder}
      {layers.map((u) => {
        const incoming = u === state.incoming
        return (
          <img
            key={u}
            src={u}
            alt=""
            aria-hidden="true"
            decoding="async"
            draggable={false}
            data-layer={incoming ? (state.fading ? 'fading-in' : 'loading') : 'shown'}
            onLoad={incoming ? () => dispatch({ type: 'loaded', url: u, reduced }) : undefined}
            onTransitionEnd={incoming ? () => dispatch({ type: 'done', url: u }) : undefined}
            className={`${className} ${incoming ? `transition-opacity duration-[600ms] motion-reduce:transition-none ${state.fading ? 'opacity-100' : 'opacity-0'}` : 'opacity-100'}`}
          />
        )
      })}
    </>
  )
}
