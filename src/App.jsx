import { app } from './firebase'

export default function App() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-slate-900 text-slate-100">
      <h1 className="text-4xl font-bold">Dynamic Adventure</h1>
      <p className="text-slate-400">
        Firebase project: <code className="text-emerald-400">{app.options.projectId}</code>
      </p>
    </main>
  )
}
