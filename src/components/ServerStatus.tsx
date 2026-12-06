import { useState } from 'react'
import { ping } from '../api'

type Status = { state: 'idle' } | { state: 'busy' } | { state: 'ok'; text: string } | { state: 'error'; text: string }

/** Proves client → functions wiring (M0). Can be removed once real callables exist. */
export function ServerStatus() {
  const [status, setStatus] = useState<Status>({ state: 'idle' })

  async function check() {
    setStatus({ state: 'busy' })
    try {
      const res = await ping({ message: 'hello' })
      setStatus({ state: 'ok', text: `${res.echo} (${new Date(res.serverTime).toLocaleTimeString()})` })
    } catch (err) {
      setStatus({ state: 'error', text: err instanceof Error ? err.message : String(err) })
    }
  }

  return (
    <div className="flex items-center gap-3 text-sm">
      <button
        type="button"
        onClick={() => void check()}
        disabled={status.state === 'busy'}
        className="rounded-md bg-emerald-600 px-3 py-1 text-white hover:bg-emerald-500 disabled:opacity-50"
      >
        Ping server
      </button>
      {status.state === 'ok' && <span className="text-emerald-400">{status.text}</span>}
      {status.state === 'error' && <span className="text-red-400">{status.text}</span>}
    </div>
  )
}
