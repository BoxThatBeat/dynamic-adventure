import { OUTCOME_TITLES, PRESET_INFO, type StorybookView } from '@adventure/shared'
import { useEffect, useRef, useState } from 'react'
import { ENDING_TONE } from '../../lib/ending'
import type { CallError } from '../../lib/errors'
import { isDecoded } from '../../lib/preload'
import { STORYBOOK_FIRST_PICTURES, pictureAspect, roman, type PictureChoice } from '../../lib/storybook'
import { BookIcon } from '../BookIcon'
import { SCENE_TINTS } from '../scene/tints'
import { btn } from '../ui'

/**
 * The storybook (M15) as a book to read: a title page (the adventure's title, the hero's name,
 * how it ended), then one chapter per place: its name, its picture full width, its passage.
 * Vertical scroll everywhere; the text keeps a comfortable measure on wide screens, pictures may
 * be wider. Every picture's frame has its final size from the start (the picture's own shape is
 * known before it loads), so nothing moves when a later picture arrives as the reader scrolls.
 */

const MEASURE = 'mx-auto w-full max-w-[38rem] px-6'

/** The one calm state while the book is written and its first pictures load (M14 rule). */
export function StorybookLoading() {
  return (
    <main data-testid="storybook-loading" aria-busy="true" className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-slate-950 px-6 text-center text-slate-100">
      <BookIcon className="h-10 w-10 text-amber-300 motion-safe:animate-pulse" />
      <p role="status" className="font-serif text-xl text-amber-100">
        Binding your storybook…
      </p>
      <p className="max-w-sm text-sm text-slate-400">The storyteller is writing down your adventure, with a picture of every place you saw. The first time can take up to a minute.</p>
    </main>
  )
}

export function StorybookError({ error, onRetry, onBack, backLabel }: { error: CallError; onRetry: () => void; onBack: () => void; backLabel: string }) {
  const notEnded = error.reason === 'adventure_not_ended'
  const title = notEnded ? 'This story is not over yet' : error.reason === 'daily_quota' ? 'No more new storybooks today' : 'The storybook could not be opened'
  return (
    <main data-testid="storybook-error" className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-slate-950 px-6 text-center text-slate-100">
      <BookIcon className="h-10 w-10 text-slate-500" />
      <h1 className="font-serif text-2xl text-amber-100">{title}</h1>
      <p role="alert" className="max-w-md text-slate-300">
        {notEnded ? 'Its storybook is written once the adventure has ended. Play it to its end first.' : error.message}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        {!notEnded && (
          <button type="button" className={btn.primary} onClick={onRetry}>
            Try again
          </button>
        )}
        <button type="button" className={btn.secondary} onClick={onBack}>
          {backLabel}
        </button>
      </div>
    </main>
  )
}

function BookPicture({ choice, alt, eager, tint }: { choice: Extract<PictureChoice, { status: 'ready' }>; alt: string; eager: boolean; tint: string }) {
  const [loaded, setLoaded] = useState(() => isDecoded(choice.url))
  const aspect = pictureAspect(choice)
  return (
    <figure className="mx-auto mt-6 w-full max-w-4xl sm:px-6">
      <div
        data-testid="storybook-frame"
        className={`relative mx-auto overflow-hidden bg-gradient-to-br sm:rounded-xl sm:shadow-2xl sm:ring-1 sm:ring-white/10 ${tint}`}
        style={{ aspectRatio: `${choice.width} / ${choice.height}`, width: `min(100%, calc(85svh * ${aspect.toFixed(4)}))` }}
      >
        <img
          data-testid="storybook-picture"
          data-orientation={choice.orientation}
          src={choice.url}
          alt={alt}
          width={choice.width}
          height={choice.height}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          draggable={false}
          onLoad={() => setLoaded(true)}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-700 ${loaded ? 'opacity-100' : 'opacity-0'}`}
        />
      </div>
    </figure>
  )
}

export interface StorybookProps {
  book: StorybookView
  /** One per passage, all decided (none `resolving`). */
  choices: readonly PictureChoice[]
  backLabel: string
  onBack: () => void
  /** Opened from the end screen: offer the saves list too at the end. */
  fromEnding: boolean
}

export function Storybook({ book, choices, backLabel, onBack, fromEnding }: StorybookProps) {
  const titleRef = useRef<HTMLHeadingElement>(null)
  const outcome = book.outcome
  const tone = outcome ? ENDING_TONE[outcome] : null
  const tint = SCENE_TINTS[book.preset]
  // The first pictures load at once (the book waited for them); later ones as the reader scrolls.
  const eager = new Set(choices.flatMap((c, i) => (c.status === 'ready' ? [i] : [])).slice(0, STORYBOOK_FIRST_PICTURES))

  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onBack()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onBack])

  return (
    <div data-testid="storybook" className="min-h-dvh bg-slate-950 text-slate-100">
      <nav aria-label="Storybook" className="sticky top-0 z-10 border-b border-white/5 bg-slate-950/85 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex h-12 max-w-4xl items-center gap-2 px-2">
          <button type="button" className={btn.ghost} onClick={onBack} aria-label={backLabel}>
            <span aria-hidden="true">←</span>
            <span className="hidden sm:inline">{backLabel}</span>
          </button>
          <p aria-hidden="true" className="min-w-0 truncate font-serif text-sm text-slate-300">
            {book.title}
          </p>
        </div>
      </nav>

      <article aria-labelledby="storybook-title" className="pb-[max(2.5rem,env(safe-area-inset-bottom))]">
        <header className={`${MEASURE} flex min-h-[calc(100svh-3rem)] flex-col items-center justify-center gap-5 py-12 text-center`}>
          <p className="text-xs uppercase tracking-[0.3em] text-slate-400">{PRESET_INFO[book.preset].label} · a storybook</p>
          <h1 id="storybook-title" ref={titleRef} tabIndex={-1} data-testid="storybook-title" className="font-serif text-4xl font-bold leading-tight text-amber-100 outline-none sm:text-6xl">
            {book.title}
          </h1>
          <p className="font-serif text-lg italic text-slate-300" data-testid="storybook-hero">
            The tale of {book.playerName}
          </p>
          <p aria-hidden="true" className="text-2xl text-amber-300/70">
            ❦
          </p>
          {outcome && tone && (
            <div data-testid="storybook-outcome">
              <p className={`font-serif text-2xl font-semibold ${tone.title}`}>{OUTCOME_TITLES[outcome]}</p>
              <p className="mt-1 text-sm text-slate-400">{tone.line}</p>
            </div>
          )}
          <p className="mt-6 text-sm text-slate-500">
            {book.passages.length} {book.passages.length === 1 ? 'chapter' : 'chapters'} · scroll to read
          </p>
        </header>

        {book.passages.map((p, i) => {
          const choice = choices[i]
          const paragraphs = p.text.split(/\n\s*\n/).filter((x) => x.trim())
          return (
            <section key={p.roomId} aria-labelledby={`chapter-${i + 1}`} data-testid="storybook-passage" data-room-id={p.roomId} className="mt-14 scroll-mt-16 first-of-type:mt-0 sm:mt-20">
              <h2 id={`chapter-${i + 1}`} className={`${MEASURE} text-center font-serif`}>
                <span className="block text-xs font-normal uppercase tracking-[0.3em] text-amber-300/80">Chapter {roman(i + 1)}</span>
                <span className="mt-1 block text-2xl font-semibold text-amber-100 sm:text-3xl">{p.roomName}</span>
              </h2>
              {choice?.status === 'ready' && <BookPicture choice={choice} alt={p.roomName} eager={eager.has(i)} tint={tint} />}
              <div className={`${MEASURE} mt-6 font-serif text-[1.125rem] leading-[1.75] text-slate-100 sm:text-[1.2rem]`}>
                {paragraphs.map((para, j) => (
                  <p key={j} className={j ? 'mt-4' : 'first-letter:float-left first-letter:mr-2 first-letter:font-serif first-letter:text-5xl first-letter:font-bold first-letter:leading-[0.9] first-letter:text-amber-200'}>
                    {para}
                  </p>
                ))}
              </div>
            </section>
          )
        })}

        <footer className={`${MEASURE} mt-20 flex flex-col items-center gap-4 text-center`}>
          <p aria-hidden="true" className="text-2xl text-amber-300/70">
            ❦
          </p>
          <p className="font-serif text-3xl italic text-amber-100">The End</p>
          {book.source === 'fallback' && <p className="max-w-sm text-xs text-slate-500">The storyteller could not write this book, so it is told in the words of your adventure as you played it.</p>}
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            <button type="button" className={btn.primary} onClick={onBack}>
              {backLabel}
            </button>
            {fromEnding && (
              <a href="#/" className={btn.secondary}>
                Back to your adventures
              </a>
            )}
          </div>
        </footer>
      </article>
    </div>
  )
}
