import { useAuth } from './authContext'

export function SignInScreen() {
  const { signIn, error } = useAuth()
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-slate-900 px-4 text-slate-100">
      <h1 className="text-center text-4xl font-bold">Find Your Own Adventure</h1>
      <p className="max-w-md text-center text-slate-400">
        An AI-told adventure where the world remembers what you do. Sign in to start or resume a story.
      </p>
      <button
        type="button"
        onClick={() => void signIn()}
        className="rounded-lg bg-white px-5 py-2.5 font-medium text-slate-900 shadow hover:bg-slate-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
      >
        Sign in with Google
      </button>
      {error && (
        <p role="alert" className="max-w-md text-center text-sm text-red-400">
          {error}
        </p>
      )}
    </main>
  )
}
