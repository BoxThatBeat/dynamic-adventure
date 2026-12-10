import type { Item, ItemClass } from '@adventure/shared'
import { useState } from 'react'
import { useAsset } from '../../hooks/useAsset'
import { isDecoded } from '../../lib/preload'

/** Simple line glyphs per item class: shown while the icon is drawn, or if it cannot be. */
const GLYPHS: Record<ItemClass, string> = {
  weapon: 'M14.5 3.5 20.5 3.5 20.5 9.5 9 21 6.5 18.5 4 21 3 20 5.5 17.5 3 15Z M12 9l3 3',
  tool: 'M14.7 6.3a4 4 0 0 0-5.4 5.2L3.5 17.3a1.8 1.8 0 0 0 2.6 2.6l5.8-5.8a4 4 0 0 0 5.2-5.4l-2.6 2.6-2.4-.4-.4-2.4z',
  consumable: 'M9 3h6 M10 3v5L5.5 17.5A2 2 0 0 0 7.3 20.5h9.4a2 2 0 0 0 1.8-3L14 8V3 M7.5 14h9',
  key: 'M14.5 9.5m-5 0a5 5 0 1 0 10 0a5 5 0 1 0-10 0 M11 13 3.5 20.5 M6 18l2 2 M8.5 15.5l2 2',
  misc: 'M12 3 20 9 16.5 20.5h-9L4 9Z',
  // M22: wearables (a shield-shaped plate, a shirt, a ring).
  armor: 'M12 3 19.5 5.5V11c0 4.7-3.2 8.3-7.5 10-4.3-1.7-7.5-5.3-7.5-10V5.5Z',
  clothing: 'M9 3.5 4 6 2.5 10.5 6 12V20.5h12V12l3.5-1.5L20 6l-5-2.5a3 3 0 0 1-6 0Z',
  accessory: 'M12 14.5m-5.5 0a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0-11 0 M9.5 5.5 12 3l2.5 2.5L12 9Z',
}

interface Props {
  item: Pick<Item, 'name' | 'class' | 'sprite'>
  className?: string
}

/**
 * Transparent item sprite from the asset cache (M3 `useAsset`). Starting items are decoded before
 * the game screen shows (M10 scene gate), so they appear at once. An item gained mid-game shows
 * its class glyph on a faint, still tile while its icon is drawn (no shimmer), then fades to the
 * picture; if it failed or the daily picture limit was hit, the glyph alone (the item stays fully
 * usable). Fills its box; the image keeps its aspect.
 */
export function ItemIcon({ item, className = 'h-full w-full' }: Props) {
  const view = useAsset(item.sprite.assetId)
  const url = view.status === 'ready' ? (view.doc.file?.url ?? null) : null
  const [loaded, setLoaded] = useState<string | null>(() => (isDecoded(url) ? url : null))
  const broken = view.status === 'failed' || view.status === 'deferred' || view.status === 'missing'
  const ready = !!url && (loaded === url || isDecoded(url))
  const showGlyph = !ready
  const drawing = !broken && !!item.sprite.assetId
  return (
    <span className={`relative inline-flex items-center justify-center ${className}`} data-icon-status={view.status}>
      {showGlyph && (
        <span aria-hidden="true" data-drawing={drawing || undefined} className={`absolute inset-[12%] flex items-center justify-center rounded-lg ${drawing ? 'bg-slate-700/30' : ''}`}>
          <svg viewBox="0 0 24 24" className="h-[70%] w-[70%] text-slate-400" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <path d={GLYPHS[item.class]} />
          </svg>
        </span>
      )}
      {url && (
        <img
          key={url}
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={() => setLoaded(url)}
          className={`relative h-full w-full object-contain drop-shadow-[0_2px_3px_rgba(0,0,0,0.55)] transition-opacity duration-200 ${ready ? 'opacity-100' : 'opacity-0'}`}
        />
      )}
    </span>
  )
}
