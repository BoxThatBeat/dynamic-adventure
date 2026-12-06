import { useEffect, useId, useRef, useState, type ReactNode } from 'react'

/**
 * Settings controls (M9), mobile-first: every row is at least 44 px tall and the whole row is the
 * tap target. Used by the settings screen and the in-game quick panel.
 */

const rowFocus = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300'

export function Switch({ label, hint, checked, onChange, testId }: { label: string; hint?: ReactNode; checked: boolean; onChange: (v: boolean) => void; testId?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      data-testid={testId}
      className={`flex min-h-11 w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-slate-800 ${rowFocus}`}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-slate-100">{label}</span>
        {hint && <span className="block text-xs text-slate-400">{hint}</span>}
      </span>
      <span aria-hidden="true" className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${checked ? 'bg-amber-500' : 'bg-slate-600'}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-[1.125rem]' : 'translate-x-0.5'}`} />
      </span>
    </button>
  )
}

/**
 * A 0..1 (or min..max) slider shown as a percentage. The value follows the thumb at once; the
 * setting is saved when the player stops moving it (so dragging does not send dozens of saves).
 */
export function Slider({
  label,
  value,
  onChange,
  min = 0,
  max = 1,
  step = 0.05,
  disabled,
  hint,
  testId,
  commitDelayMs = 350,
}: {
  label: string
  value: number
  onChange: (v: number) => void
  min?: number
  max?: number
  step?: number
  disabled?: boolean
  hint?: ReactNode
  testId?: string
  commitDelayMs?: number
}) {
  const id = useId()
  const [draft, setDraft] = useState<number | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const shown = draft ?? value
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), [])
  const change = (v: number) => {
    setDraft(v)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = null
      setDraft(null)
      if (v !== value) onChange(v)
    }, commitDelayMs)
  }
  return (
    <div className={`flex min-h-11 flex-col justify-center gap-1 px-2 py-1.5 ${disabled ? 'opacity-50' : ''}`}>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-slate-100">
          {label}
        </label>
        <span className="tabular-nums text-sm text-slate-300" aria-hidden="true">
          {Math.round(shown * 100)}%
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={shown}
        disabled={disabled}
        data-testid={testId}
        aria-valuetext={`${Math.round(shown * 100)}%`}
        onChange={(e) => change(Number(e.target.value))}
        className="h-8 w-full cursor-pointer accent-amber-400 disabled:cursor-not-allowed"
      />
      {hint && <span className="text-xs text-slate-400">{hint}</span>}
    </div>
  )
}

/** One-of-a-few choice as a row of buttons (radio group). Wraps to two rows on narrow phones when needed. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  hint,
  testId,
  twoRowsOnPhones,
}: {
  label: string
  value: T
  options: ReadonlyArray<{ value: T; label: string; aria?: string }>
  onChange: (v: T) => void
  hint?: ReactNode
  testId?: string
  /** Long labels: two per row on phones, one row from `sm` up. */
  twoRowsOnPhones?: boolean
}) {
  const id = useId()
  return (
    <div className="flex flex-col gap-1.5 px-2 py-1.5" data-testid={testId}>
      <span id={id} className="text-slate-100">
        {label}
      </span>
      <div role="radiogroup" aria-labelledby={id} className={twoRowsOnPhones ? 'grid grid-cols-2 gap-1.5 sm:flex' : 'flex flex-wrap gap-1.5'}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            aria-label={o.aria}
            onClick={() => onChange(o.value)}
            className={`min-h-11 min-w-11 flex-1 basis-0 whitespace-nowrap rounded-lg border px-3 text-sm ${rowFocus} ${
              o.value === value ? 'border-amber-400 bg-amber-500/15 font-semibold text-amber-100' : 'border-slate-600 bg-slate-800/60 text-slate-200 hover:bg-slate-700'
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
      {hint && <span className="text-xs text-slate-400">{hint}</span>}
    </div>
  )
}

export function SettingsGroup({ title, description, children, id }: { title: string; description?: ReactNode; children: ReactNode; id?: string }) {
  const headingId = useId()
  return (
    <section aria-labelledby={headingId} id={id} className="rounded-2xl border border-slate-800 bg-slate-900/60 p-2 sm:p-3">
      <h2 id={headingId} className="px-2 pb-1 pt-1 text-sm font-semibold uppercase tracking-wide text-amber-300">
        {title}
      </h2>
      {description && <p className="px-2 pb-2 text-sm text-slate-400">{description}</p>}
      <div className="flex flex-col divide-y divide-slate-800/70">{children}</div>
    </section>
  )
}
