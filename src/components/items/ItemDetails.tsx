import type { Item } from '@adventure/shared'
import type { ReactNode } from 'react'
import { itemStats } from '../../lib/hotbarSelection'
import { ItemIcon } from './ItemIcon'

interface Props {
  item: Item
  /**
   * `panel`: the selected hotbar item's sheet (large icon, tags, a two-line description);
   * `row`: one line of a list such as the trade panel (small icon, the numbers, one line of description).
   */
  variant?: 'panel' | 'row'
  /** Beside the name (the panel's close button, a row's price and button). */
  aside?: ReactNode
}

/** How a class reads (M22: the armor class in the game's British spelling). */
const CLASS_LABELS: Partial<Record<Item['class'], string>> = { armor: 'armour' }

/**
 * What an item is (M21: one component wherever an item is described, so every place shows the
 * same numbers): icon, name, class and every stat it has (lib/hotbarSelection itemStats), tags and
 * description. Used by the hotbar's item panel and the trade panel; a new kind of stat (M22's
 * worn slots and bonuses) is added to itemStats once and shows in both.
 */
export function ItemDetails({ item, variant = 'panel', aside }: Props) {
  const stats = itemStats(item)
  const row = variant === 'row'
  return (
    <div className="min-w-0" data-testid="item-details">
      <div className={`flex items-start ${row ? 'gap-2' : 'gap-2.5'}`}>
        <span className={`shrink-0 rounded-lg bg-slate-800/80 p-0.5 ${row ? 'h-10 w-10' : 'h-12 w-12'}`}>
          <ItemIcon item={item} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className={`truncate font-bold leading-tight text-amber-200 ${row ? 'text-sm' : 'text-base'}`}>{item.name}</h3>
          <p className="text-xs text-slate-400" data-testid="item-stats">
            <span className="capitalize">{CLASS_LABELS[item.class] ?? item.class}</span>
            {stats.length > 0 && <span> · {stats.join(' · ')}</span>}
          </p>
          {row && item.description && <p className="truncate text-xs leading-snug text-slate-300">{item.description}</p>}
        </div>
        {aside}
      </div>
      {!row && item.tags.length > 0 && (
        <ul className="mt-1.5 flex flex-wrap gap-1" aria-label="Tags">
          {item.tags.map((t) => (
            <li key={t} className="rounded-full bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
              {t.replace(/_/g, ' ')}
            </li>
          ))}
        </ul>
      )}
      {!row && item.description && <p className="mt-1.5 line-clamp-2 text-[13px] wide:line-clamp-3 leading-snug text-slate-300">{item.description}</p>}
    </div>
  )
}
