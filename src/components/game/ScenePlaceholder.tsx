import type { Character, Preset, Room } from '@adventure/shared'

const TINTS: Record<Preset, string> = {
  fantasy: 'from-emerald-900 via-slate-900 to-amber-950',
  scifi: 'from-cyan-950 via-slate-900 to-orange-950',
  noir: 'from-slate-800 via-slate-950 to-zinc-900',
  horror: 'from-violet-950 via-slate-950 to-stone-900',
}

interface Props {
  preset: Preset
  room: Room | null
  characters: Character[]
}

/**
 * Text stand-in for the scene. M3 replaces this with the layered <Scene> (background for the
 * current orientation + sprites at room.slots); keep the outer box so the layout stays put.
 */
export function ScenePlaceholder({ preset, room, characters }: Props) {
  return (
    <div data-testid="scene" className={`relative flex h-full w-full flex-col justify-end overflow-hidden bg-gradient-to-br ${TINTS[preset]} p-4`}>
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(255,255,255,0.08),transparent_60%)]" />
      {characters.length > 0 && (
        <ul className="relative mb-3 flex flex-wrap gap-2" aria-label="Characters here">
          {characters.map((c) => (
            <li key={c.id} className={`rounded-full px-3 py-1 text-sm ${c.hostile ? 'bg-red-900/70 text-red-100' : 'bg-slate-800/80 text-slate-100'}`}>
              {c.name}
              <span className="ml-1 text-xs opacity-70">
                {c.stats.hp}/{c.stats.maxHp}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="relative">
        <h2 className="text-xl font-bold text-white drop-shadow lg:text-3xl">{room?.name ?? '…'}</h2>
        {room && <p className="mt-1 line-clamp-3 max-w-2xl text-sm text-slate-200/90 lg:line-clamp-none lg:text-base">{room.description}</p>}
      </div>
    </div>
  )
}
