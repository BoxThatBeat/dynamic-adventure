import { useAuth } from '../auth/authContext'

export function UserMenu() {
  const { user, signOut } = useAuth()
  if (!user) return null
  const name = user.displayName || user.email || 'Adventurer'
  return (
    <div className="flex items-center gap-3">
      {user.photoURL && <img src={user.photoURL} alt="" className="h-8 w-8 rounded-full" referrerPolicy="no-referrer" />}
      <span className="hidden max-w-40 truncate text-sm text-slate-300 sm:inline" data-testid="user-name">
        {name}
      </span>
      <button
        type="button"
        onClick={() => void signOut()}
        className="min-h-11 rounded-md border border-slate-600 px-3 py-1 text-sm text-slate-200 hover:bg-slate-800"
      >
        Sign out
      </button>
    </div>
  )
}
