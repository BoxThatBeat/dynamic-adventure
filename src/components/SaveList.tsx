import { MAX_SAVES, MAX_TITLE_CHARS, OUTCOME_TITLES, PRESET_INFO } from '@adventure/shared'
import { useState, type FormEvent } from 'react'
import { timeAgo } from '../lib/time'
import type { SaveSummary } from '../hooks/useSaves'
import { ConfirmDialog } from './ConfirmDialog'
import { BookIcon } from './BookIcon'
import { MediaScope } from '../hooks/mediaScope'
import { AssetThumb } from './scene/AssetThumb'
import { btn, input } from './ui'

interface Props {
  saves: SaveSummary[]
  onResume: (id: string) => void
  /** Finished saves (M15): open their storybook. */
  onStorybook?: (id: string) => void
  onNew: () => void
  onRename: (id: string, title: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
  now?: number
}

/** The signed-in home: up to MAX_SAVES slots (with a thumbnail of the current room) plus "New adventure". */
export function SaveList({ saves, onResume, onStorybook, onNew, onRename, onDelete, now }: Props) {
  const full = saves.length >= MAX_SAVES
  const [renaming, setRenaming] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<SaveSummary | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function confirmDelete() {
    if (!deleting) return
    setBusy(true)
    setError(null)
    try {
      await onDelete(deleting.id)
      setDeleting(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby="saves-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="saves-heading" className="text-2xl font-bold">
            Your adventures
          </h1>
          <p className="text-sm text-slate-400" data-testid="save-count">
            {saves.length} / {MAX_SAVES} save slots used · progress saves automatically after every step
          </p>
        </div>
        <button type="button" className={`${btn.primary} w-full sm:w-auto`} onClick={onNew} disabled={full}>
          New adventure
        </button>
      </div>
      {full && (
        <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-200" role="note">
          All {MAX_SAVES} slots are full. Delete an adventure to start a new one.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {saves.map((s) => (
          <li key={s.id}>
            <SaveCard
              save={s}
              now={now}
              renaming={renaming === s.id}
              onResume={() => onResume(s.id)}
              onStorybook={onStorybook ? () => onStorybook(s.id) : undefined}
              onStartRename={() => setRenaming(s.id)}
              onCancelRename={() => setRenaming(null)}
              onRename={async (title) => {
                await onRename(s.id, title)
                setRenaming(null)
              }}
              onDelete={() => setDeleting(s)}
            />
          </li>
        ))}
        {Array.from({ length: Math.max(0, MAX_SAVES - saves.length) }, (_, i) => (
          <li key={`empty-${i}`} aria-hidden="true" className="hidden h-24 items-center justify-center self-start rounded-xl border border-dashed border-slate-700 text-sm text-slate-500 md:flex">
            Empty slot
          </li>
        ))}
      </ul>
      {saves.length === 0 && <p className="text-slate-400">No adventures yet. Start one — it only takes a moment.</p>}
      {deleting && (
        <ConfirmDialog title="Delete this adventure?" confirmLabel="Delete" busy={busy} onConfirm={() => void confirmDelete()} onCancel={() => setDeleting(null)}>
          <p>
            “{deleting.adventure.title}” and all its progress will be gone for good. This cannot be undone.
          </p>
        </ConfirmDialog>
      )}
    </section>
  )
}

interface CardProps {
  save: SaveSummary
  now?: number
  renaming: boolean
  onResume: () => void
  onStorybook?: () => void
  onStartRename: () => void
  onCancelRename: () => void
  onRename: (title: string) => Promise<void>
  onDelete: () => void
}

function SaveCard({ save, now, renaming, onResume, onStorybook, onStartRename, onCancelRename, onRename, onDelete }: CardProps) {
  const a = save.adventure
  const ended = a.status === 'ended'
  return (
    <article
      className={`flex h-full flex-col gap-3 overflow-hidden rounded-xl border bg-slate-900/80 p-4 ${ended ? 'border-amber-500/30' : 'border-slate-700'}`}
      aria-label={a.title}
      data-status={a.status}
    >
      <MediaScope adventureId={save.id}>
        <AssetThumb assetId={a.thumbnailAssetId} preset={a.preset} className="-mx-4 -mt-4 aspect-[16/7] sm:aspect-[16/8]" />
      </MediaScope>
      {renaming ? (
        <RenameForm initial={a.title} onCancel={onCancelRename} onSave={onRename} />
      ) : (
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold" title={a.title}>
            {a.title}
          </h2>
          <p className="text-sm text-slate-400">
            {PRESET_INFO[a.preset].label} · {ended ? `${a.turn} turns` : `Act ${a.act} · Turn ${a.turn}`}
          </p>
          {ended && (
            <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs" data-testid="finished-badge">
              <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-semibold text-amber-200">Finished</span>
              {a.ending && <span className="text-slate-300">{OUTCOME_TITLES[a.ending.outcome]}</span>}
              <span className="text-slate-500">· still uses a slot until deleted</span>
            </p>
          )}
          <p className="text-xs text-slate-500">Last played {timeAgo(a.updatedAtMs, now)}</p>
        </div>
      )}
      {!renaming && (
        <div className="mt-auto flex flex-wrap gap-2">
          <button type="button" className={`${btn.primary} flex-1`} onClick={onResume}>
            {ended ? 'View ending' : 'Resume'}
          </button>
          {ended && onStorybook && (
            <button type="button" className={`${btn.secondary} flex-1`} onClick={onStorybook} aria-label={`Storybook of ${a.title}`}>
              <BookIcon />
              Storybook
            </button>
          )}
          <button type="button" className={btn.secondary} onClick={onStartRename} aria-label={`Rename ${a.title}`}>
            Rename
          </button>
          <button type="button" className={btn.secondary} onClick={onDelete} aria-label={`Delete ${a.title}`}>
            Delete
          </button>
        </div>
      )}
    </article>
  )
}

function RenameForm({ initial, onSave, onCancel }: { initial: string; onSave: (title: string) => Promise<void>; onCancel: () => void }) {
  const [title, setTitle] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function submit(e: FormEvent) {
    e.preventDefault()
    const clean = title.trim()
    if (!clean) return setError('The title cannot be empty.')
    setBusy(true)
    setError(null)
    try {
      await onSave(clean)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }
  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-2">
      <label className="text-sm text-slate-400" htmlFor="rename-input">
        New title
      </label>
      <input id="rename-input" className={input} value={title} maxLength={MAX_TITLE_CHARS} onChange={(e) => setTitle(e.target.value)} autoFocus disabled={busy} />
      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" className={`${btn.primary} flex-1`} disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className={btn.secondary} onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  )
}
