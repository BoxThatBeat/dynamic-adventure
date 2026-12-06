import type { PlayerSettings } from '@adventure/shared'
import { useEffect } from 'react'
import { setReducedMotionOverride } from '../lib/motion'
import { useSettings } from './settingsContext'

/** Root font size per text-size setting (the UI is sized in rem, so everything scales). */
const TEXT_SIZE_PERCENT: Record<PlayerSettings['display']['textSize'], number> = { small: 87.5, medium: 100, large: 112.5, xlarge: 125 }

/**
 * Applies display settings that live outside any one screen (M9): the root text size and the
 * reduced-motion override (`<html data-motion="reduce">` + the JS check in lib/motion.ts).
 * Rendered once inside the settings provider. Renders nothing.
 */
export function DisplayBridge() {
  const { textSize, motion } = useSettings().settings.display
  useEffect(() => {
    const root = document.documentElement
    root.style.fontSize = textSize === 'medium' ? '' : `${TEXT_SIZE_PERCENT[textSize]}%`
    root.dataset.textSize = textSize
    return () => {
      root.style.fontSize = ''
      delete root.dataset.textSize
    }
  }, [textSize])
  useEffect(() => {
    const reduce = motion === 'reduce'
    if (reduce) document.documentElement.dataset.motion = 'reduce'
    else delete document.documentElement.dataset.motion
    setReducedMotionOverride(reduce)
    return () => {
      delete document.documentElement.dataset.motion
      setReducedMotionOverride(false)
    }
  }, [motion])
  return null
}
