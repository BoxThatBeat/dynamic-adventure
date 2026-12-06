import { slugify } from '@adventure/shared'
import { POSTCARD_SIZE, type PostcardFormat } from './layout'
import { renderPostcard, type PostcardContent } from './render'

/** Draw the postcard on a fresh canvas at its fixed export size and encode a PNG. */
export async function renderPostcardPng(content: PostcardContent): Promise<Blob> {
  const { width, height } = POSTCARD_SIZE[content.format]
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('This browser cannot draw postcards (no canvas).')
  renderPostcard(ctx, content)
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The postcard could not be encoded.'))), 'image/png'))
}

export function postcardFilename(title: string, format: PostcardFormat): string {
  return `${slugify(title) || 'adventure'}-postcard-${format === 'portrait' ? 'phone' : 'wide'}.png`
}

/** True when the Web Share API can share this file (phones, some desktops). */
export function canShareFile(file: File): boolean {
  try {
    return typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })
  } catch {
    return false
  }
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.rel = 'noopener'
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** Share via the Web Share API with the file where supported, otherwise download it. */
export async function sharePostcard(blob: Blob, filename: string, title: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const file = new File([blob], filename, { type: 'image/png' })
  if (canShareFile(file)) {
    try {
      await navigator.share({ files: [file], title, text: `${title} — my Find Your Own Adventure postcard` })
      return 'shared'
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled'
      // Some browsers refuse at share time (permissions): fall back to a download.
    }
  }
  downloadBlob(blob, filename)
  return 'downloaded'
}
