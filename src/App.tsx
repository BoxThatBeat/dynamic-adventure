import { AuthGate } from './auth/AuthGate'
import { ServerStatus } from './components/ServerStatus'
import { UserMenu } from './components/UserMenu'

export default function App() {
  return (
    <AuthGate>
      <div className="flex min-h-screen flex-col bg-slate-900 text-slate-100">
        <header className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <span className="font-semibold">Find Your Own Adventure</span>
          <UserMenu />
        </header>
        <main className="flex flex-1 flex-col items-center justify-center gap-4 p-4">
          <p className="text-slate-400">Your adventures will appear here.</p>
          <ServerStatus />
        </main>
      </div>
    </AuthGate>
  )
}
