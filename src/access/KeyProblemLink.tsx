import { hrefFor } from '../lib/route'

/**
 * M18: the way from a "your Gemini key…" message to the key settings (Replace / Remove, and the
 * guide). `from`: the adventure to come back to.
 */
export function KeyProblemLink({ from }: { from?: string | null }) {
  return (
    <a
      href={`${hrefFor(from ? { name: 'settings', from } : { name: 'settings' })}`}
      className="inline-flex min-h-11 items-center font-semibold whitespace-nowrap text-amber-300 underline underline-offset-2 hover:text-amber-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
      data-testid="key-problem-link"
    >
      Your Gemini key
    </a>
  )
}
