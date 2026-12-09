import { PLAYER_ID, characterDefense, type Character } from '@adventure/shared'
import type { HitFeedback } from '../../lib/combat'
import { useSceneGeometry } from '../scene/sceneGeometry'
import { DefenceBadge } from './DefenceBadge'
import { HpBar } from './HpBar'

/** Height of an HP plate above an enemy's head (px), and the speech-bubble lift that clears it. */
export const HP_PLATE_HEIGHT = 22
export const HP_PLATE_LIFT = HP_PLATE_HEIGHT + 6

interface Props {
  /** Enemies still fighting (their HP plate sits above their head). */
  enemies: Character[]
  /** Slot of every character standing in the room. */
  slotOf: Record<string, string>
  /** Defeated characters lying in the room (hit marks can still land on them). */
  fallen: Character[]
  targetId: string | null
  /** Px of the scene covered by the header (top) and the phone story sheet (bottom). */
  insets: { top: number; bottom: number }
  /** Hit / miss marks of the entry that just arrived; `key` changes per entry (restarts the effect). */
  feedback: { key: string; marks: HitFeedback[] } | null
  onTarget?: (id: string) => void
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/**
 * Combat layer over the scene (M6), positioned with useSceneGeometry().slotBox so it follows
 * the cover-cropped background on any screen: an HP plate above each enemy's head (kept clear
 * of the header and the phone story sheet; tap it to target that enemy, the target gets a red
 * ring) and the hit / miss / critical marks of the newest log entry over the sprites (hits on
 * the player float at the bottom of the visible scene). Motion is toned down under prefers-reduced-motion
 * (see index.css .hit-*).
 */
export function CombatOverlay({ enemies, slotOf, fallen, targetId, insets, feedback, onTarget }: Props) {
  const geometry = useSceneGeometry()
  if (!geometry) return null
  const { width: W, height: H } = geometry.layout.container
  const top = insets.top + 4
  const bottom = H - insets.bottom - HP_PLATE_HEIGHT - 4
  const slotFor = (id: string) => slotOf[id] ?? fallen.find((c) => c.id === id)?.slotId ?? null

  return (
    <>
      {enemies.map((e) => {
        const slot = slotOf[e.id]
        const box = slot ? geometry.slotBox(slot) : null
        if (!box) return null
        // M20: wide enough for the defence too.
        const width = clamp(box.width * 0.9, 100, 140)
        const left = clamp(box.head.x - width / 2, 4, W - width - 4)
        const y = clamp(box.head.y - HP_PLATE_HEIGHT - 2, top, Math.max(top, bottom))
        const on = e.id === targetId
        return (
          <button
            key={e.id}
            type="button"
            data-testid="enemy-hp"
            data-character-id={e.id}
            aria-label={`Target ${e.name}, ${e.stats.hp} of ${e.stats.maxHp} health, defence ${characterDefense(e)}`}
            aria-pressed={on}
            disabled={!onTarget}
            onClick={() => onTarget?.(e.id)}
            className={`absolute z-10 flex items-center gap-1 rounded-full px-1.5 shadow-md backdrop-blur-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${on ? 'bg-red-950/85 ring-2 ring-red-400' : 'bg-slate-950/75 ring-1 ring-white/10'}`}
            style={{ left, top: y, width, height: HP_PLATE_HEIGHT }}
          >
            <HpBar hp={e.stats.hp} maxHp={e.stats.maxHp} enemy className="min-w-0 flex-1" />
            <span className="shrink-0 text-[10px] font-semibold tabular-nums leading-none text-red-100">
              {e.stats.hp}/{e.stats.maxHp}
            </span>
            <DefenceBadge character={e} className="text-[10px] font-semibold leading-none text-sky-200" />
          </button>
        )
      })}

      {feedback?.marks.map((m) => {
        const label = m.kind === 'miss' ? 'Miss' : m.kind === 'crit' ? `Crit −${m.damage}` : `−${m.damage}`
        const tone = m.kind === 'miss' ? 'text-slate-100' : m.kind === 'crit' ? 'text-amber-300 text-2xl' : 'text-red-400 text-xl'
        if (m.targetId === PLAYER_ID) {
          return (
            <div
              key={`${feedback.key}:${m.targetId}`}
              data-testid="hit-mark"
              data-kind={m.kind}
              data-target="player"
              role="status"
              className={`hit-float pointer-events-none absolute z-30 whitespace-nowrap rounded-full bg-slate-950/70 px-3 py-1 text-base font-black drop-shadow ${tone}`}
              // Bottom of the visible scene, next to the player's HP in the controls (heads, plates
              // and speech bubbles are at the top).
              style={{ left: W / 2, top: Math.max(top, H - insets.bottom - 56) }}
            >
              {m.kind === 'miss' ? 'They miss you' : `You ${label}`}
            </div>
          )
        }
        const slot = slotFor(m.targetId)
        const box = slot ? geometry.slotBox(slot) : null
        if (!box) return null
        const markTop = clamp(box.top + box.height * 0.3, top, Math.max(top, H - insets.bottom - 40))
        return (
          <div key={`${feedback.key}:${m.targetId}`} className="pointer-events-none">
            {m.kind !== 'miss' && (
              <div
                aria-hidden="true"
                className="hit-flash absolute z-10 rounded-full"
                style={{
                  left: box.left + box.width * 0.1,
                  top: box.top + box.height * 0.15,
                  width: box.width * 0.8,
                  height: box.height * 0.55,
                  background: m.kind === 'crit' ? 'radial-gradient(closest-side, rgba(251,191,36,0.75), transparent)' : 'radial-gradient(closest-side, rgba(239,68,68,0.7), transparent)',
                }}
              />
            )}
            <div
              data-testid="hit-mark"
              data-kind={m.kind}
              data-target={m.targetId}
              className={`hit-float absolute z-30 whitespace-nowrap font-black [text-shadow:0_2px_4px_rgba(0,0,0,0.9)] ${tone}`}
              style={{ left: box.head.x, top: markTop }}
            >
              {label}
            </div>
          </div>
        )
      })}
    </>
  )
}
