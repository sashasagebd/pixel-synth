/**
 * Automation (Milestone 20) on a knob or fader: whether a lane moves its
 * setting, and while SONG plays, the lane's value to show instead of the
 * knob's own. Re-renders only when the shown value moves visibly.
 */

import { useEffect, useRef, useState } from 'react'
import { useApp } from '../app/context'
import { laneActs, laneFor, laneValue, paramOf } from '../state/automation'
import { useProject } from '../state/projectStore'
import { toKnob } from '../state/sound'
import { onFrame } from './frameLoop'

/** Which setting a control is: a track's (or MASTER's, trackId null) automation key. */
export type AutoRef = { trackId: string | null; key: string }

export function useAutomated(ref: AutoRef | undefined, value: number): { shown: number; automated: boolean } {
  const lane = useProject((p) => (ref ? laneFor(p.song, ref.trackId, ref.key) : undefined))
  const acts = useProject((p) => (lane ? laneActs(p, lane) : false))
  const spec = useProject((p) => (lane ? paramOf(p, lane)?.spec : undefined))
  const song = useProject((p) => p.song.mode === 'song')
  const { playing, position } = useApp()
  const [live, setLive] = useState<number | null>(null)
  const following = acts && playing && song && spec !== undefined && lane !== undefined

  useEffect(() => {
    if (!following) return
    return onFrame(() => {
      const v = laneValue(lane.points, spec, position())
      setLive((prev) => (prev !== null && Math.abs(toKnob(spec, prev) - toKnob(spec, v)) < 0.004 ? prev : v))
    })
  }, [following, lane, spec, position])

  return { shown: following && live !== null ? live : value, automated: acts }
}

/**
 * Recording knob moves (Milestone 20b): while REC records in SONG, grabbing
 * a knob is a touch, written into its lane instead of changing the knob's own
 * setting. `move` returns true when it was recorded; `value` is the hand's
 * value to show while held.
 */
export function useAutoTouch(ref: AutoRef | undefined) {
  const { autoRec } = useApp()
  const touching = useRef(false)
  const [value, setValue] = useState<number | null>(null)
  const setting = ref && { trackId: ref.trackId, param: ref.key }
  return {
    value,
    begin(v: number) {
      touching.current = !!setting && !!autoRec?.touch(setting, v)
      if (touching.current) setValue(v)
    },
    move(v: number): boolean {
      if (touching.current && setting && autoRec?.move(setting, v)) {
        setValue(v)
        return true
      }
      if (touching.current) setValue(null)
      touching.current = false
      return false
    },
    end() {
      if (touching.current && setting) autoRec?.release(setting)
      touching.current = false
      setValue(null)
    },
  }
}
