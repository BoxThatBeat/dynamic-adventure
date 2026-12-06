import { Component, type ErrorInfo, type ReactNode } from 'react'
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
