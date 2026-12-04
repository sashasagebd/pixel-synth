/**
 * Hardware knobs (Milestone 22): a CC from a linked control sets its setting
 * like a mouse drag would: undoable (a turn merges into one step), and while
 * REC records in SONG mode, written into the setting's lane as a touch that
 * ends once the knob has rested briefly.
 */

import type { AutoRecorder } from '../audio/autoRecorder'
import { paramOf, setSetting } from '../state/automation'
import { projectStore } from '../state/projectStore'
import { fromKnob } from '../state/sound'
import { midiLearn } from '../midi/midiLearn'

/** A hardware touch ends this long after the knob last moved. */
const TOUCH_REST_MS = 300

const touches = new Map<string, number>() // setting -> timer

export function handleControl(channel: number, cc: number, value: number, autoRec: AutoRecorder | null) {
  const link = midiLearn.control(channel, cc)
  if (!link) return // just learned, or not linked
  const p = projectStore.get()
  const trackId = link.target.trackId === 'keys' ? p.keysTrackId : null
  const setting = { trackId, param: link.target.key }
  const param = paramOf(p, setting)
  if (!param) return // e.g. a synth knob while the keyboard plays a kit
  const v = fromKnob(param.spec, value / 127)

  const key = `${trackId ?? ''}|${setting.param}`
  const recording = touches.has(key) ? autoRec?.move(setting, v) : autoRec?.touch(setting, v)
  if (recording) {
    clearTimeout(touches.get(key))
    touches.set(
      key,
      window.setTimeout(() => {
        touches.delete(key)
        autoRec?.release(setting)
      }, TOUCH_REST_MS),
    )
    return
  }
  clearTimeout(touches.get(key))
  touches.delete(key)
  projectStore.set((q) => setSetting(q, trackId, setting.param, v))
}
