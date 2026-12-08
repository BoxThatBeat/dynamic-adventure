import { hotspotActionText, hotspotVerb, itemUseText, type Hotspot } from '@adventure/shared'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { hitBox } from '../../lib/sceneLayout'
import { useSceneGeometry } from './sceneGeometry'

interface Props {
  hotspots: Hotspot[]
  /** "Look" toggle: show every hotspot (outline + label) and act on a single tap. */
  revealed: boolean
  disabled: boolean
  onActivate: (hotspot: Hotspot) => void
  /** Px of the scene hidden under the header: labels go below hotspots that reach into it. */
  topInset?: number
  /** Name of the selected hotbar item (M5): tapping a hotspot uses it there. */
  usingItem?: string | null
}

/**
 * Hidden hotspots (M4), rendered under the character sprites. Touch first: a hotspot is
 * invisible until found. With a mouse, hovering reveals it and a click acts; on touch the first
 * tap reveals it ("tap again") and the second acts; with Look on, all are shown and one tap acts.
 * Tap areas are at least 44 px even when the painted feature is small. Acting submits the text
 * equivalent ("I examine the rusty lever") as a normal turn, marked as a hotspot tap.
 */
export function HotspotLayer({ hotspots, revealed, disabled, onActivate, topInset = 0, usingItem = null }: Props) {
  const geometry = useSceneGeometry()
  const [armed, setArmed] = useState<string | null>(null)
  const [hovered, setHovered] = useState<string | null>(null)
  const pointerType = useRef<string>('mouse')
  const layerRef = useRef<HTMLDivElement>(null)

  // A tap anywhere else hides an armed hotspot again.
  useEffect(() => {
    if (!armed) return
    const onDown = (e: globalThis.PointerEvent) => {
      if (!(e.target instanceof Node) || !layerRef.current?.contains(e.target)) setArmed(null)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [armed])

  if (!geometry || !hotspots.length) return null
  const items = hotspots.flatMap((h) => {
    const box = geometry.hotspotBox(h)
    return box ? [{ h, box, hit: hitBox(geometry.layout, box) }] : []
  })

  const activate = (h: Hotspot) => {
    setArmed(null)
    if (!disabled) onActivate(h)
  }
  const onClick = (h: Hotspot, viaKeyboard: boolean) => {
    const touch = pointerType.current === 'touch' || pointerType.current === 'pen'
    if (revealed || viaKeyboard || !touch || armed === h.id) activate(h)
    else setArmed(h.id)
  }

  return (
    <div ref={layerRef} data-testid="hotspot-layer" className="absolute inset-0">
      {items.map(({ h, box, hit }) => {
        const shown = revealed || armed === h.id || hovered === h.id
        // Every label at once (Look, or "always outlined"): short labels inside their own box, at its
        // top, so neighbours (which never overlap, M13) cannot collide, even stacked one above the
        // other on a phone; the full action shows above / below on hover / focus.
        const compact = revealed && hovered !== h.id && armed !== h.id
        const action = usingItem ? itemUseText(usingItem, { label: h.label }) : hotspotActionText(h)
        const verb = usingItem ? `Use ${usingItem} on` : hotspotVerb(h.kind)
        const labelAbove = box.top - 30 > topInset
        // Keep the label on screen near the left/right edges.
        const cx = hit.left + hit.width / 2
        const W = geometry.layout.container.width
        const align = cx < 100 ? { left: Math.max(0, box.left - hit.left) } : cx > W - 100 ? { right: Math.max(0, hit.left + hit.width - (box.left + box.width)) } : { left: '50%', transform: 'translateX(-50%)' }
        return (
          <button
            key={h.id}
            type="button"
            data-testid="hotspot"
            data-hotspot-id={h.id}
            data-shown={shown}
            aria-label={action}
            aria-disabled={disabled || undefined}
            className="group absolute cursor-pointer rounded-lg focus:outline-none"
            style={{ left: hit.left, top: hit.top, width: hit.width, height: hit.height }}
            onPointerDown={(e: PointerEvent) => (pointerType.current = e.pointerType || 'mouse')}
            onPointerEnter={(e: PointerEvent) => e.pointerType === 'mouse' && setHovered(h.id)}
            onPointerLeave={() => setHovered((v) => (v === h.id ? null : v))}
            onFocus={() => setHovered(h.id)}
            onBlur={() => setHovered((v) => (v === h.id ? null : v))}
            onClick={(e) => onClick(h, e.detail === 0)}
          >
            <span
              aria-hidden="true"
              className={`absolute rounded-lg transition-opacity duration-200 ${shown ? 'opacity-100' : 'opacity-0'} border-2 border-dashed border-amber-300/90 bg-amber-200/10 shadow-[0_0_14px_rgba(251,191,36,0.45)]`}
              style={{ left: box.left - hit.left, top: box.top - hit.top, width: box.width, height: box.height }}
            />
            {shown && (
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute z-10 bg-slate-950/85 font-semibold text-amber-100 shadow ${compact ? 'w-max whitespace-normal rounded-lg px-1.5 py-0.5 text-center text-[11px] leading-tight' : 'whitespace-nowrap rounded-full px-2.5 py-1 text-xs'}`}
                style={
                  compact
                    ? { left: box.left - hit.left + box.width / 2, top: box.top - hit.top + 3, transform: 'translateX(-50%)', maxWidth: Math.max(64, box.width - 4) }
                    : { ...align, ...(labelAbove ? { bottom: hit.top + hit.height - box.top + 4 } : { top: box.top - hit.top + box.height + 4 }) }
                }
              >
                {armed === h.id && !revealed ? `Tap again: ${verb} ${h.label}` : compact ? h.label.charAt(0).toUpperCase() + h.label.slice(1) : `${verb} ${h.label}`}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
