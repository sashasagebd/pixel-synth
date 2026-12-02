import { createContext, useContext } from 'react'
import type { WindowType } from './types'

/** What window contents can ask of the window system. Provided by WindowSystem. */
export type WindowActions = {
  /** Opens a track window (e.g. a sequencer) on a track, at the first free spot. */
  openTrackWindow: (type: WindowType, trackId: string) => void
  /** Points an existing track window at another track. */
  setWindowTrack: (windowId: string, trackId: string) => void
}

export const WindowActionsContext = createContext<WindowActions | null>(null)

export function useWindowActions(): WindowActions {
  const v = useContext(WindowActionsContext)
  if (!v) throw new Error('useWindowActions must be used inside WindowSystem')
  return v
}
