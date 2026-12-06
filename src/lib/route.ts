import { useEffect, useState } from 'react'

/** Tiny hash router: `#/` saves, `#/new` new game, `#/play/<id>` game. Survives reloads. */
export type Route = { name: 'saves' } | { name: 'new' } | { name: 'play'; adventureId: string }

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#/, '')
  if (path === '/new') return { name: 'new' }
  const play = /^\/play\/([A-Za-z0-9_-]+)$/.exec(path)
  if (play) return { name: 'play', adventureId: play[1]! }
  return { name: 'saves' }
}

export function hrefFor(route: Route): string {
  if (route.name === 'new') return '#/new'
  if (route.name === 'play') return `#/play/${route.adventureId}`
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
