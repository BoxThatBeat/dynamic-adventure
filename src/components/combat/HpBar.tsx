/** A slim health bar (green → amber → red; enemies in red tones). */
export function HpBar({ hp, maxHp, enemy = false, className = '' }: { hp: number; maxHp: number; enemy?: boolean; className?: string }) {
  const pct = Math.max(0, Math.min(100, Math.round((hp / Math.max(1, maxHp)) * 100)))
  const colour = enemy ? (pct > 50 ? 'bg-red-500' : pct > 25 ? 'bg-orange-500' : 'bg-amber-400') : pct > 50 ? 'bg-emerald-500' : pct > 25 ? 'bg-amber-500' : 'bg-red-500'
  return (
    <span className={`block h-1.5 overflow-hidden rounded-full bg-slate-700/90 ${className}`} role="presentation">
      <span className={`block h-full transition-[width] duration-500 motion-reduce:transition-none ${colour}`} style={{ width: `${pct}%` }} />
    </span>
  )
}
