import { MAX_INPUT_CHARS } from '@adventure/shared'
import type { FormEvent, KeyboardEvent, ReactNode, RefObject } from 'react'
import { Spinner } from '../Spinner'

interface Props {
  value: string
  onChange: (value: string) => void
  onSubmit: (text: string) => void
  disabled: boolean
  pending: boolean
  placeholder?: string
  /** Character the next line is addressed to (speech bubble Reply / character Talk). */
  addressee?: { name: string } | null
  onClearAddressee?: () => void
  /** Selected hotbar item the next line uses (M5). */
  item?: { name: string } | null
  onClearItem?: () => void
  /** Show the "Using <item>" chip (off when the item panel above already shows the selection). */
  itemChip?: boolean
  inputRef?: RefObject<HTMLTextAreaElement | null>
  /** M20: a control before the text box in the same row (the phone's "back to the scene" button). */
  leading?: ReactNode
}

function Chip({ children, onClear, clearLabel, testId }: { children: ReactNode; onClear?: () => void; clearLabel: string; testId: string }) {
  return (
    <p className="flex min-w-0 items-center gap-1 rounded-full bg-amber-500/15 py-0.5 pl-3 text-sm text-amber-100" data-testid={testId}>
      <span className="truncate">{children}</span>
      <button
        type="button"
        onClick={onClear}
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-lg leading-none hover:bg-amber-500/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
        aria-label={clearLabel}
      >
        ×
      </button>
    </p>
  )
}

/** Bottom input bar. Enter sends (Shift+Enter for a new line); text is kept until the turn succeeds. */
export function TurnInput({
  value,
  onChange,
  onSubmit,
  disabled,
  pending,
  placeholder = 'What do you do?',
  addressee = null,
  onClearAddressee,
  item = null,
  onClearItem,
  itemChip = true,
  inputRef,
  leading,
}: Props) {
  const text = value.trim()
  const send = (e?: FormEvent) => {
    e?.preventDefault()
    if (!text || disabled || pending) return
    onSubmit(text)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) send(e)
    if (e.key === 'Escape') {
      // Handled here: nothing else closes on this Escape (M16: the phone transcript).
      if (item || addressee) e.preventDefault()
      if (item) onClearItem?.()
      else if (addressee) onClearAddressee?.()
    }
  }
  // Short enough to stay on one line on a phone (the textarea sizes to its placeholder).
  const hint = item ? 'What do you do with it?' : addressee ? `Say something to ${addressee.name}…` : placeholder
  return (
    <form onSubmit={send} className="flex flex-col gap-1.5">
      {(addressee || (item && itemChip)) && (
        <div className="flex min-w-0 flex-wrap gap-1.5">
          {item && itemChip && (
            <Chip testId="using-item" onClear={onClearItem} clearLabel={`Stop using ${item.name}`}>
              Using <strong>{item.name}</strong>
            </Chip>
          )}
          {addressee && (
            <Chip testId="addressee" onClear={onClearAddressee} clearLabel={`Stop talking to ${addressee.name}`}>
              Talking to <strong>{addressee.name}</strong>
            </Chip>
          )}
        </div>
      )}
      <div className="flex items-end gap-2">
      {leading}
      <label htmlFor="turn-input" className="sr-only">
        {item ? `What you do with the ${item.name}` : addressee ? `Say something to ${addressee.name}` : 'Your action'}
      </label>
      <textarea
        ref={inputRef}
        id="turn-input"
        rows={1}
        value={value}
        maxLength={MAX_INPUT_CHARS}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={hint}
        disabled={disabled}
        enterKeyHint="send"
        autoComplete="off"
        className="max-h-32 min-h-11 flex-1 resize-none rounded-xl border border-slate-600 bg-slate-900 px-3 py-2.5 text-base text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none focus:ring-1 focus:ring-amber-400 disabled:opacity-60 [field-sizing:content]"
      />
      <button
        type="submit"
        disabled={!text || disabled || pending}
        className="inline-flex min-h-11 min-w-16 items-center justify-center rounded-xl bg-amber-500 px-4 font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
      >
        {pending ? <Spinner /> : 'Send'}
      </button>
      </div>
    </form>
  )
}
