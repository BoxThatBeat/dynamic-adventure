import { characterDefense, type Character } from '@adventure/shared'

/**
 * M20: an enemy's defence (the number an attack roll must reach: 10 + armour + agility, as the rules
 * engine counts it), shown wherever its health is: a small shield with the number. Screen readers
 * get "defence 12".
 */
export function DefenceBadge({ character, className = '' }: { character: Pick<Character, 'stats'>; className?: string }) {
  const defence = characterDefense(character as Character)
  return (
    <span className={`inline-flex shrink-0 items-center gap-0.5 tabular-nums ${className}`} data-testid="enemy-defence" role="img" aria-label={`defence ${defence}`} title={`Defence ${defence}: an attack must roll this or more to hit`}>
      <svg aria-hidden="true" viewBox="0 0 24 24" className="h-[1.1em] w-[1.1em]" fill="currentColor">
        <path d="M12 2.5 4.5 5.3v6.1c0 4.6 3.1 8.6 7.5 10.1 4.4-1.5 7.5-5.5 7.5-10.1V5.3z" opacity="0.9" />
      </svg>
      <span aria-hidden="true">{defence}</span>
    </span>
  )
}
