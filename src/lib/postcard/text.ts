/**
 * Canvas text wrapping (M7 postcards), with the measurer passed in so it is testable without a
 * canvas. Words longer than a line are broken by characters; text past `maxLines` ends in "…".
 */
export function wrapText(measure: (s: string) => number, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  if (!words.length || maxLines < 1) return []
  const lines: string[] = []
  let line = ''
  let truncated = false
  const pushWord = (word: string) => {
    // Break a single overlong word.
    let rest = word
    while (measure(rest) > maxWidth && rest.length > 1) {
      let cut = rest.length - 1
      while (cut > 1 && measure(rest.slice(0, cut)) > maxWidth) cut--
      lines.push(rest.slice(0, cut))
      rest = rest.slice(cut)
    }
    return rest
  }
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!
    const candidate = line ? `${line} ${word}` : word
    if (measure(candidate) <= maxWidth) {
      line = candidate
      continue
    }
    if (line) lines.push(line)
    line = pushWord(word)
    if (lines.length >= maxLines) {
      truncated = true
      break
    }
  }
  if (!truncated && line) lines.push(line)
  if (lines.length > maxLines) {
    lines.length = maxLines
    truncated = true
  }
  if (truncated || lines.join(' ').length < words.join(' ').length) {
    const last = lines.length - 1
    let tail = lines[last]!
    while (tail && measure(`${tail}…`) > maxWidth) tail = tail.slice(0, -1).trimEnd()
    lines[last] = `${tail.replace(/[\s,.;:]+$/, '')}…`
  }
  return lines
}
