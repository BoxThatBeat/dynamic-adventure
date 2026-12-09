import { useAccess } from '../access/accessContext'
import { useAuth } from '../auth/authContext'

export function UserMenu() {
  const { user, signOut } = useAuth()
  const info = useAccess()
  if (!user) return null
  const name = user.displayName || user.email || 'Adventurer'
  // M19: the admin page link, for the admin only (the server re-checks on every admin call).
  const admin = info?.access.admin === true
  const pending = info?.access.pendingRequests ?? 0
  return (
    <div className="flex items-center gap-3">
      {admin && (
        <a
          href="#/admin"
          data-testid="admin-link"
          aria-label={pending > 0 ? `Admin, ${pending} request${pending === 1 ? '' : 's'} waiting` : 'Admin'}
          className="relative inline-flex min-h-11 items-center rounded-md border border-slate-600 px-3 py-1 text-sm text-slate-200 hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
        >
          Admin
          {pending > 0 && (
            <span
              aria-hidden="true"
              data-testid="admin-badge"
              className="absolute -top-1.5 -right-1.5 inline-flex min-h-5 min-w-5 items-center justify-center rounded-full bg-amber-500 px-1 text-xs font-bold text-slate-950"
            >
              {pending > 99 ? '99+' : pending}
            </span>
          )}
        </a>
      )}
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
