import { useEffect } from 'react'
import { audioEngine } from '../lib/audio/engine'
import { useSettings } from './settingsContext'

/**
 * Keeps the shared audio engine in step with the player's settings (master volume, mute, pause
 * in the background) and unlocks audio on the first tap or key press (mobile autoplay rules).
 * Rendered once, inside the settings provider. Renders nothing.
 */
export function AudioBridge() {
  const { settings } = useSettings()
  const { muted, masterVolume, pauseInBackground } = settings.audio
  useEffect(() => audioEngine.installUnlock(), [])
  // App in the background (other tab or app, screen off): pause voices and music, resume after.
  useEffect(() => {
    if (!pauseInBackground) {
      audioEngine.setSuspended(false)
      return
    }
    const sync = () => audioEngine.setSuspended(document.visibilityState === 'hidden')
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => {
      document.removeEventListener('visibilitychange', sync)
      audioEngine.setSuspended(false)
    }
  }, [pauseInBackground])
  useEffect(() => {
    audioEngine.setMaster({ muted, volume: masterVolume })
    if (muted) audioEngine.stopAll()
  }, [muted, masterVolume])
  return null
}
