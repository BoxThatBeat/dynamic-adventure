import { checkGeminiKeyFormat, type KeySummary } from '@adventure/shared'
import { useId, useRef, useState } from 'react'
import { setGeminiKey } from '../api'
import { Spinner } from '../components/Spinner'
import { btn, input } from '../components/ui'
import { errorText } from '../lib/errors'

type Status = { kind: 'idle' } | { kind: 'checking' } | { kind: 'problem'; message: string } | { kind: 'saved'; last4: string }

export interface KeyFormProps {
  /** Called once Google accepted the key and the server stored it. */
  onSaved: (key: KeySummary) => void
  submitLabel?: string
  /** The submit call (the `setGeminiKey` callable); injectable for tests. */
  submit?: typeof setGeminiKey
  autoFocus?: boolean
}

/**
 * The key field (M18). The key is treated as a password: a password-type input with autocomplete,
 * spellcheck and autocorrect off and password managers asked to ignore it; it is never held in
 * React state (the input is uncontrolled and read once on submit), the field is emptied the moment
 * the form is submitted, nothing is written to local or session storage, and the only place the
 * key goes is the one HTTPS request to the server. The server answers with the last 4 characters.
 */
export function KeyForm({ onSaved, submitLabel = 'Use my key', submit = setGeminiKey, autoFocus = false }: KeyFormProps) {
  const ref = useRef<HTMLInputElement>(null)
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const id = useId()
  const hintId = `${id}-hint`
  const statusId = `${id}-status`

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault()
    const field = ref.current
    if (!field || status.kind === 'checking') return
    const raw = field.value
    field.value = ''
    const format = checkGeminiKeyFormat(raw)
    if (!format.ok) {
      setStatus({ kind: 'problem', message: `${format.message} Paste it again.` })
      field.focus()
      return
    }
    setStatus({ kind: 'checking' })
    try {
      const res = await submit(format.key)
      if (res.status === 'saved') {
        setStatus({ kind: 'saved', last4: res.key.last4 })
        onSaved(res.key)
      } else {
        setStatus({ kind: 'problem', message: res.message })
        ref.current?.focus()
      }
    } catch (err) {
      setStatus({ kind: 'problem', message: errorText(err) })
    }
  }

  const checking = status.kind === 'checking'
  return (
    <form className="flex w-full flex-col gap-2" onSubmit={(e) => void onSubmit(e)} data-testid="key-form" noValidate>
      <label htmlFor={id} className="text-sm font-semibold text-slate-200">
        Your Gemini API key
      </label>
      <input
        ref={ref}
        id={id}
        name="gemini-api-key"
        type="password"
        className={`${input} font-mono`}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        data-1p-ignore="true"
        data-lpignore="true"
        data-bwignore="true"
        data-form-type="other"
        placeholder="Paste the key here"
        aria-describedby={`${hintId} ${statusId}`}
        aria-invalid={status.kind === 'problem' ? true : undefined}
        disabled={checking}
        autoFocus={autoFocus}
        data-testid="key-input"
      />
      <p id={hintId} className="text-xs text-slate-400">
        Google checks it with a free call that spends nothing. It is stored encrypted; only its last four characters are ever shown again.
      </p>
      <button type="submit" className={btn.primary} disabled={checking} data-testid="key-submit">
        {checking ? (
          <>
            <Spinner /> Checking with Google…
          </>
        ) : (
          submitLabel
        )}
      </button>
      <p id={statusId} role={status.kind === 'problem' ? 'alert' : 'status'} className={`min-h-5 text-sm ${status.kind === 'problem' ? 'text-red-300' : 'text-emerald-300'}`} data-testid="key-status">
        {status.kind === 'checking' ? 'Checking your key with Google…' : status.kind === 'problem' ? status.message : status.kind === 'saved' ? `Key ••••${status.last4} saved.` : ''}
      </p>
    </form>
  )
}
