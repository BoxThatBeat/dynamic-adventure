import { Component, type ErrorInfo, type ReactNode } from 'react'
import { isChunkLoadError } from '../lib/chunkReload'
import { btn } from './ui'

interface State {
  error: Error | null
}

/**
 * Top-level error boundary (M8): a crash in any screen shows a calm recovery card instead of a
 * blank page. Progress is saved server-side after every step, so recovering loses nothing.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('UI crashed', error, info.componentStack)
  }

  private reset = () => this.setState({ error: null })

  override render() {
    if (!this.state.error) return this.props.children
    if (isChunkLoadError(this.state.error)) {
      // M14: part of the game could not be loaded, almost always because a newer version was
      // published while this tab was open (or the connection dropped). A reload fixes both.
      return (
        <main role="alert" data-testid="update-screen" className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-slate-950 px-6 text-center text-slate-100">
          <h1 className="text-2xl font-bold">A new version is ready</h1>
          <p className="max-w-md text-slate-300">
            The game was updated while this page was open, or the connection dropped for a moment. Reload to carry on: your adventure is saved after every step.
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <button type="button" className={btn.primary} onClick={() => window.location.reload()}>
              Reload
            </button>
            <button
              type="button"
              className={btn.secondary}
              onClick={() => {
                window.location.hash = '#/'
                window.location.reload()
              }}
            >
              Back to your adventures
            </button>
          </div>
        </main>
      )
    }
    return (
      <main role="alert" className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-slate-950 px-6 text-center text-slate-100">
        <h1 className="text-2xl font-bold">Something went wrong</h1>
        <p className="max-w-md text-slate-300">The page hit an unexpected problem. Your adventure is saved after every step, so nothing is lost.</p>
        <p className="max-w-md break-words font-mono text-xs text-slate-500">{this.state.error.message}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <button type="button" className={btn.primary} onClick={this.reset}>
            Try again
          </button>
          <button
            type="button"
            className={btn.secondary}
            onClick={() => {
              window.location.hash = '#/'
              this.reset()
            }}
          >
            Back to your adventures
          </button>
          <button type="button" className={btn.secondary} onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      </main>
    )
  }
}
