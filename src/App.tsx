import { Suspense, useEffect } from 'react'
import { useAccess } from './access/accessContext'
import { AccessGate } from './access/AccessGate'
import { AuthGate } from './auth/AuthGate'
import { useAuth } from './auth/authContext'
import { ErrorBoundary } from './components/ErrorBoundary'
import { OfflineBanner } from './components/OfflineBanner'
import { lazyWithReload } from './lib/chunkReload'
import { Spinner } from './components/Spinner'
import { useRoute } from './lib/route'
import { AudioBridge } from './settings/AudioBridge'
import { DisplayBridge } from './settings/DisplayBridge'
import { SettingsProvider } from './settings/SettingsProvider'
import { SavesScreen } from './screens/SavesScreen'

// Code-split (M8): the game screen (scene, combat, ending), the storybook (M15) and the new-game form load on demand,
// so the saves screen (the signed-in home) starts fast on a phone. M14: a chunk that a newer deploy
// removed reloads the page once (lib/chunkReload.ts).
const GameScreen = lazyWithReload(() => import('./screens/GameScreen').then((m) => ({ default: m.GameScreen })))
const NewGameScreen = lazyWithReload(() => import('./screens/NewGameScreen').then((m) => ({ default: m.NewGameScreen })))
const StorybookScreen = lazyWithReload(() => import('./screens/StorybookScreen').then((m) => ({ default: m.StorybookScreen })))
const SettingsScreen = lazyWithReload(() => import('./screens/SettingsScreen').then((m) => ({ default: m.SettingsScreen })))
const AdminScreen = lazyWithReload(() => import('./screens/AdminScreen').then((m) => ({ default: m.AdminScreen })))

function Loading() {
  return (
    <main className="flex min-h-dvh items-center justify-center gap-2 text-slate-400" aria-busy="true">
      <Spinner /> Loading…
    </main>
  )
}

function Screens() {
  const route = useRoute()
  const { user } = useAuth()
  // M19: the admin page exists only for the admin; anyone else is sent to the saves screen (the
  // admin callables refuse them anyway).
  const isAdmin = useAccess()?.access.admin === true
  const strayAdmin = route.name === 'admin' && !isAdmin
  useEffect(() => {
    if (strayAdmin) window.location.replace('#/')
  }, [strayAdmin])
  return (
    <SettingsProvider uid={user!.uid}>
      <AudioBridge />
      <DisplayBridge />
      <div className="min-h-dvh bg-slate-950 text-slate-100">
        <Suspense fallback={<Loading />}>
          {route.name === 'play' ? (
            <GameScreen key={route.adventureId} adventureId={route.adventureId} />
          ) : route.name === 'storybook' ? (
            <StorybookScreen key={route.adventureId} adventureId={route.adventureId} from={route.from} />
          ) : route.name === 'new' ? (
            <NewGameScreen />
          ) : route.name === 'settings' ? (
            <SettingsScreen from={route.from ?? null} />
          ) : route.name === 'admin' && isAdmin ? (
            <AdminScreen />
          ) : (
            <SavesScreen />
          )}
        </Suspense>
      </div>
    </SettingsProvider>
  )
}

export default function App() {
  return (
    <ErrorBoundary>
      <OfflineBanner />
      <AuthGate>
        {/* Guest list: nothing below (listeners, callables, game UI) mounts for a stranger. */}
        <AccessGate>
          <Screens />
        </AccessGate>
      </AuthGate>
    </ErrorBoundary>
  )
}
