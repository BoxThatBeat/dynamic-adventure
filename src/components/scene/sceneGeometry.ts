import { type Hotspot, type Orientation, type Rect, type Room } from '@adventure/shared'
import { createContext, useContext } from 'react'
import { clipToContainer, rectToScreen, spriteBox, toScreen, type Box, type CoverLayout, type SpriteBox } from '../../lib/sceneLayout'

/**
 * Positioning API for anything drawn on top of the scene (M4 speech bubbles and hotspots, M6
 * combat effects). Coordinates in the world are 0–1 of the background *image* per orientation;
 * the image is shown with `object-fit: cover`, so always map through this (never through the
 * scene box size directly). All results are px relative to the scene box, i.e. for children
 * of <Scene> positioned `absolute`.
 */
export interface SceneGeometry {
  /** Orientation of the background actually shown: pick slot/hotspot coordinates for this one. */
  orientation: Orientation
  layout: CoverLayout
  toScreen(x: number, y: number): { x: number; y: number }
  rectToScreen(rect: Rect): Box
  /** Hotspot rect for the shown orientation, clipped to the visible scene (null if cropped off). */
  hotspotBox(hotspot: Hotspot): Box | null
  /** Box of the sprite at a slot (head = speech-bubble anchor). Width uses `aspect` (w/h). */
  slotBox(slotId: string, aspect?: number): SpriteBox | null
}

export function makeGeometry(layout: CoverLayout, orientation: Orientation, room: Room | null, defaultAspect: number): SceneGeometry {
  return {
    orientation,
    layout,
    toScreen: (x, y) => toScreen(layout, x, y),
    rectToScreen: (rect) => rectToScreen(layout, rect),
    hotspotBox: (hotspot) => clipToContainer(layout, rectToScreen(layout, hotspot[orientation])),
    slotBox: (slotId, aspect = defaultAspect) => {
      const slot = room?.slots.find((s) => s.id === slotId)
      return slot ? spriteBox(layout, slot[orientation], orientation, aspect) : null
    },
  }
}

export const SceneGeometryContext = createContext<SceneGeometry | null>(null)

/** Geometry of the enclosing <Scene> (null before it has been measured). */
export function useSceneGeometry(): SceneGeometry | null {
  return useContext(SceneGeometryContext)
}
