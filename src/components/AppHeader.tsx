import type { ReactNode } from 'react'
import { UserMenu } from './UserMenu'

export function AppHeader({ left }: { left?: ReactNode }) {
  return (
    <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-800 bg-slate-950/90 px-4 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] backdrop-blur sm:px-6">
      {left ?? (
        <a href="#/" className="font-semibold tracking-tight text-amber-300">
          Find Your Own Adventure
        </a>
      )}
      <UserMenu />
    </header>
  )
}
