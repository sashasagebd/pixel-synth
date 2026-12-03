import { useSyncExternalStore } from 'react'
import type { TakeRecorder, TakeState } from '../audio/takeRecorder'

const IDLE: TakeState = { phase: 'idle' }
const noop = () => () => {}

/** The recorder's current state (idle, counting in, recording, done...), re-rendering on change. */
export function useTake(takes: TakeRecorder | null): TakeState {
  return useSyncExternalStore(takes ? (l) => takes.subscribe(l) : noop, () => takes?.current ?? IDLE)
}
