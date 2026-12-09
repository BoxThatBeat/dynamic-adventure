import { useEffect, useState } from 'react'

/**
 * Tiny hash router: `#/` saves, `#/new` new game, `#/play/<id>` game, `#/story/<id>` a finished
 * adventure's storybook opened from the saves (M15; `#/story/<id>/from-ending` when opened from
 * the end screen, so closing it goes back there), `#/settings` (from the saves) and
 * `#/settings/from/<id>` (opened in a game; Back returns to it) (M9), `#/admin` (M19, admin only). Survives reloads. The old
 * postcard address `#/play/<id>/postcard` (M7, removed in M15) opens the storybook instead.
 */
export type Route =
  | { name: 'saves' }
  | { name: 'new' }
  | { name: 'play'; adventureId: string }
  | { name: 'storybook'; adventureId: string; from: 'saves' | 'ending' }
  | { name: 'settings'; from?: string }
  /** M19: the admin page (rendered only for the admin; anyone else gets the saves screen). */
  | { name: 'admin' }

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#/, '')
  if (path === '/new') return { name: 'new' }
  if (path === '/settings') return { name: 'settings' }
  if (path === '/admin') return { name: 'admin' }
  const settings = /^\/settings\/from\/([A-Za-z0-9_-]+)$/.exec(path)
  if (settings) return { name: 'settings', from: settings[1]! }
  const story = /^\/story\/([A-Za-z0-9_-]+)(\/from-ending)?$/.exec(path)
  if (story) return { name: 'storybook', adventureId: story[1]!, from: story[2] ? 'ending' : 'saves' }
  const play = /^\/play\/([A-Za-z0-9_-]+)(\/postcard)?$/.exec(path)
  if (play) return play[2] ? { name: 'storybook', adventureId: play[1]!, from: 'saves' } : { name: 'play', adventureId: play[1]! }
  return { name: 'saves' }
}

export function hrefFor(route: Route): string {
  if (route.name === 'new') return '#/new'
  if (route.name === 'admin') return '#/admin'
  if (route.name === 'settings') return route.from ? `#/settings/from/${route.from}` : '#/settings'
  if (route.name === 'play') return `#/play/${route.adventureId}`
  if (route.name === 'storybook') return `#/story/${route.adventureId}${route.from === 'ending' ? '/from-ending' : ''}`
  return '#/'
}

export function navigate(route: Route): void {
  window.location.hash = hrefFor(route)
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash))
  useEffect(() => {
    const onChange = () => setRoute(parseRoute(window.location.hash))
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return route
}
