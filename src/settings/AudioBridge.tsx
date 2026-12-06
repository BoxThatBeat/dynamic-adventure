import { useEffect } from 'react'
import { audioEngine } from '../lib/audio/engine'
import { useSettings } from './settingsContext'

/**
 * Keeps the shared audio engine in step with the player's settings (master volume, mute) and
 * unlocks audio on the first tap or key press (mobile autoplay rules). Rendered once, inside
 * the settings provider. Renders nothing.
 */
export function AudioBridge() {
  const { settings } = useSettings()
  const { muted, masterVolume } = settings.audio
  useEffect(() => audioEngine.installUnlock(), [])
  useEffect(() => {
    audioEngine.setMaster({ muted, volume: masterVolume })
    if (muted) audioEngine.stopAll()
  }, [muted, masterVolume])
  return null
}
