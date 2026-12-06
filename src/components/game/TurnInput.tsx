import { MAX_INPUT_CHARS } from '@adventure/shared'
import type { FormEvent, KeyboardEvent } from 'react'
import { Spinner } from '../Spinner'

interface Props {
  value: string
  onChange: (value: string) => void
  onSubmit: (text: string) => void
  disabled: boolean
  pending: boolean
  placeholder?: string
}

/** Bottom input bar. Enter sends (Shift+Enter for a new line); text is kept until the turn succeeds. */
export function TurnInput({ value, onChange, onSubmit, disabled, pending, placeholder = 'What do you do?' }: Props) {
  const text = value.trim()
  const send = (e?: FormEvent) => {
    e?.preventDefault()
    if (!text || disabled || pending) return
    onSubmit(text)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) send(e)
  }
  return (
    <form onSubmit={send} className="flex items-end gap-2">
      <label htmlFor="turn-input" className="sr-only">
        Your action
      </label>
      <textarea
        id="turn-input"
        rows={1}
        value={value}
        maxLength={MAX_INPUT_CHARS}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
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
    </form>
  )
}
