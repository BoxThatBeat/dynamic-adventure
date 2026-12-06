import { deleteAdventure, renameAdventure } from '../api'
import { useAuth } from '../auth/authContext'
import { AppHeader } from '../components/AppHeader'
import { SaveList } from '../components/SaveList'
import { Spinner } from '../components/Spinner'
import { useSaves } from '../hooks/useSaves'
import { toCallError } from '../lib/errors'
import { navigate } from '../lib/route'

export function SavesScreen() {
  const { user } = useAuth()
  const { saves, loading, error } = useSaves(user!.uid)
  const wrap = async (fn: () => Promise<unknown>) => {
    try {
      await fn()
    } catch (err) {
      throw new Error(toCallError(err).message)
    }
  }
  return (
    <div className="flex min-h-dvh flex-col">
      <AppHeader />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:px-6">
        {loading ? (
          <p className="flex items-center gap-2 text-slate-400" aria-busy="true">
            <Spinner /> Loading your adventures…
          </p>
        ) : error ? (
          <p role="alert" className="text-red-400">
            Could not load your adventures: {error}
          </p>
        ) : (
          <SaveList
            saves={saves}
            onNew={() => navigate({ name: 'new' })}
            onResume={(id) => navigate({ name: 'play', adventureId: id })}
            onPostcard={(id) => navigate({ name: 'play', adventureId: id, postcard: true })}
            onRename={(id, title) => wrap(() => renameAdventure({ adventureId: id, title }))}
            onDelete={(id) => wrap(() => deleteAdventure({ adventureId: id }))}
          />
        )}
      </main>
    </div>
  )
}
