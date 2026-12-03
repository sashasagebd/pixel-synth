/**
 * Timing for recording the live input in time with the loop (Milestone 9).
 * Pure, so it's tested on its own.
 *
 * An in-time take always gets a 1-bar count-in, then starts on a bar that
 * lines up with its own length (a 2-bar take on bar 1, 3, 5...), because the
 * track it lands on loops from bar 1 at that length. From stopped, the
 * count-in plays before bar 1 (the transport starts one bar early).
 */

import { BAR_TICKS, BEATS_PER_BAR, MAX_BARS, PPQ } from '../state/project.ts'

export const TAKE_BARS = [1, 2, 4] as const
export type TakeBars = (typeof TAKE_BARS)[number]

/** Longest free take: the sample library's limit. */
export const MAX_FREE_SECONDS = 120

export type TakePlan = {
  /** Where the transport starts (stopped) or is (playing), in ticks. */
  countInTick: number
  /** Recording runs from startTick to endTick (absolute ticks). */
  startTick: number
  endTick: number
  /** Ticks of the count-in clicks (one per beat of the count-in bar). */
  clicks: number[]
}

/**
 * Plans an in-time take. `position` is the transport's current tick when
 * playing (ignored when stopped).
 */
export function planTake(bars: TakeBars, playing: boolean, position: number): TakePlan {
  const length = bars * BAR_TICKS
  // Count-in: the bar before bar 1 from stopped; otherwise the next full bar.
  const countInTick = playing ? (Math.floor(Math.max(0, position) / BAR_TICKS) + 1) * BAR_TICKS : -BAR_TICKS
  const earliest = countInTick + BAR_TICKS
  const startTick = Math.ceil(earliest / length) * length
  const clicks = Array.from({ length: BEATS_PER_BAR }, (_, i) => countInTick + i * PPQ)
  return { countInTick, startTick, endTick: startTick + length, clicks }
}

/** Bars still to wait (after the count-in) before recording starts. 0 once recording is due. */
export function barsUntil(plan: TakePlan, tick: number): number {
  return Math.max(0, Math.ceil((plan.startTick - tick) / BAR_TICKS))
}

/** Is this tick inside the count-in bar? */
export const inCountIn = (plan: TakePlan, tick: number) => tick >= plan.countInTick && tick < plan.countInTick + BAR_TICKS

/**
 * The audio frames to keep. You play along with what you hear, which reaches
 * your ears `latency` seconds after it's scheduled, and your playing reaches
 * the recorder later by the input's delay; `latency` is both together.
 */
export function takeFrames(startTime: number, endTime: number, latency: number, sampleRate: number): { from: number; to: number } {
  return { from: Math.round((startTime + latency) * sampleRate), to: Math.round((endTime + latency) * sampleRate) }
}

/**
 * The loop length (in bars) for a free take put on a kit: long enough for the
 * whole take at this tempo, up to the longest pattern.
 */
export function barsForSeconds(seconds: number, bpm: number): number {
  const bar = (60 / bpm) * BEATS_PER_BAR
  return Math.max(1, Math.min(MAX_BARS, Math.ceil(seconds / bar - 1e-6)))
}
