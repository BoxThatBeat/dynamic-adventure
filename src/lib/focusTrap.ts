import { useEffect, type RefObject } from 'react'

const FOCUSABLE = 'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** True when focus is inside an open modal dialog other than (and not inside) `own`. */
export function otherModalHasFocus(own: HTMLElement): boolean {
  const active = document.activeElement
  const modal = active instanceof Element ? active.closest('[aria-modal="true"]') : null
  return !!modal && modal !== own && !own.contains(modal)
}

/** True when a modal dialog other than (and not inside) `own` is open (M16: Escape belongs to the top one). */
export function otherModalOpen(own: HTMLElement): boolean {
  return [...document.querySelectorAll('[aria-modal="true"]')].some((m) => m !== own && !own.contains(m))
}

/**
 * Modal focus handling (M8): while `active`, Tab and Shift+Tab cycle inside `ref`, and when the
 * dialog closes focus goes back to whatever had it before (the button that opened it).
 */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, active = true): void {
  useEffect(() => {
    if (!active) return
    const previous = document.activeElement as HTMLElement | null
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !ref.current) return
      // Another modal opened over this one (M16: the journal over the phone transcript) has the focus: its own trap rules.
      if (otherModalHasFocus(ref.current)) return
      const items = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement)
      if (!items.length) return
      const first = items[0]!
      const last = items.at(-1)!
      const inside = ref.current.contains(document.activeElement)
      if (e.shiftKey && (document.activeElement === first || !inside)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      if (previous && document.contains(previous)) previous.focus?.()
    }
  }, [ref, active])
}
