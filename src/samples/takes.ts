/**
 * Saving a recorded take (Milestone 9): as a WAV in the sample library,
 * through the same checks as an imported file, and optionally on a new kit
 * track that loops it.
 */

import type { Take } from '../audio/takeRecorder'
import { barsForSeconds } from '../audio/recordPlan'
import { encodeWav } from '../io/wav'
import { projectStore } from '../state/projectStore'
import { addTakeTrack, canAddTrack, nextTakeName } from '../state/tracks'
import { sampleLibrary } from './library'

export const canPutOnKit = () => canAddTrack(projectStore.get(), 'drum')

/** The name the take will get: "REC 1", "REC 2"... */
export const takeName = () => nextTakeName(projectStore.get(), sampleLibrary.get().map((s) => s.name))

/** The loop length a take gets on a kit: its own bars, or enough bars for a free take at the current tempo. */
export const takeBars = (take: Take) => take.bars ?? barsForSeconds(take.seconds, projectStore.get().bpm)

/** Saves the take to the library; with `putOnKit`, also adds a track that plays it. Throws ImportError with a message. */
export async function saveTake(take: Take, putOnKit: boolean): Promise<string> {
  const name = takeName()
  const wav = encodeWav(take.channels, take.sampleRate)
  const bytes = wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength) as ArrayBuffer
  const meta = await sampleLibrary.importBytes(name, name, 'audio/wav', bytes)
  if (putOnKit) {
    const bars = takeBars(take)
    projectStore.set((p) => addTakeTrack(p, meta.id, name, bars).project)
  }
  return name
}
