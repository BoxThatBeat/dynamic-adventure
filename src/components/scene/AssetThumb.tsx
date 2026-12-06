import type { Preset } from '@adventure/shared'
import { useAsset } from '../../hooks/useAsset'
import { SCENE_TINTS } from './tints'

/**
 * Small room picture (saves screen; M7 postcards can reuse it). Uses the background's server-made
 * thumbnail (~360 px WebP) when there is one, so the saves list stays light on mobile data.
 */
export function AssetThumb({ assetId, preset, className = '' }: { assetId: string | null; preset: Preset; className?: string }) {
  const view = useAsset(assetId)
  const file = view.status === 'ready' ? (view.doc.thumb ?? view.doc.file) : null
  const working = !!assetId && (view.status === 'loading' || view.status === 'pending' || view.status === 'waiting' || view.status === 'generating')
  return (
    <div aria-hidden="true" className={`relative overflow-hidden bg-gradient-to-br ${SCENE_TINTS[preset]} ${working ? 'shimmer' : ''} ${className}`}>
      {file && <img src={file.url} alt="" loading="lazy" decoding="async" draggable={false} className="absolute inset-0 h-full w-full object-cover" />}
    </div>
  )
}
