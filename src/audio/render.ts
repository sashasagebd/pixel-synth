/**
 * Offline export: plays the project into an OfflineAudioContext (faster than
 * real time, silently) with the same instruments, samples, effects and mix
 * as live playback. Live input can't be rendered (nothing to play from); a
 * recorded input would be stored audio and render like any sample.
 */

import type { Project } from '../state/project'
import { SharedFx } from './fx'
import { renderSeconds } from './renderPlan'
import { SampleBank } from './sampleBank'
import { Clock, notesInRange, noteTiming, secondsPerTick } from './scheduler'
import { TrackRack } from './tracks'
import meterWorkletUrl from './worklets/meter.worklet.ts?worker&url'

export const RENDER_SAMPLE_RATE = 44100
const MASTER_LEVEL = 0.8 // same as live playback
const HEADROOM = 0.98 // if the render clips, it's turned down to just under full scale

export type RenderResult = {
  channels: Float32Array[]
  sampleRate: number
  seconds: number
  /** The mix peaked above full scale and was turned down to fit. */
  normalized: boolean
  /** Live input tracks were left out. */
  skippedInput: boolean
}

export async function renderProject(
  project: Project,
  { loops, tail, onProgress }: { loops: number; tail: number; onProgress?: (fraction: number) => void },
): Promise<RenderResult> {
  const skippedInput = project.tracks.some((t) => t.kind === 'input')
  const p: Project = { ...project, tracks: project.tracks.filter((t) => t.kind !== 'input') }
  const { music, total } = renderSeconds(p, loops, tail)
  const length = Math.max(1, Math.ceil(total * RENDER_SAMPLE_RATE))

  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length, sampleRate: RENDER_SAMPLE_RATE })
  await ctx.audioWorklet.addModule(meterWorkletUrl) // channel meters (unused here, but part of the graph)
  const master = new GainNode(ctx, { gain: MASTER_LEVEL })
  master.connect(ctx.destination)
  const fx = new SharedFx(ctx, master)
  const bank = new SampleBank(ctx)
  const rack = new TrackRack(ctx, master, fx, bank)
  rack.sync(p)
  fx.sync(p.fx, p.bpm)

  // Samples must be decoded before notes are booked (playback never waits).
  const used = new Set<string>()
  for (const t of p.tracks) if (t.kind === 'drum') for (const r of t.rows) if (r.source.kind === 'sample') used.add(r.source.sampleId)
  await Promise.all([...used].map((id) => bank.load(id)))

  // Book every note of every repeat, exactly as the live scheduler would.
  const clock = new Clock()
  clock.bpm = p.bpm
  const spt = secondsPerTick(p.bpm)
  const endTick = Math.round(music / spt)
  for (const due of notesInRange(p, 0, endTick)) {
    const { time, duration } = noteTiming(clock, due, p.swing)
    rack.instrument(due.track.id)?.trigger(due.note.pitch, due.note.velocity, time, duration, due.note.glideIn === true)
  }

  // Progress: pause the render at each tenth to report it.
  if (onProgress) {
    for (let i = 1; i < 10; i++) {
      const at = (total * i) / 10
      void ctx.suspend(at).then(() => {
        onProgress(i / 10)
        void ctx.resume()
      })
    }
  }

  const buffer = await ctx.startRendering()
  onProgress?.(1)
  const channels = [buffer.getChannelData(0), buffer.getChannelData(1)].map((c) => new Float32Array(c))

  let peak = 0
  for (const c of channels) for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]))
  const normalized = peak > 1
  if (normalized) {
    const g = HEADROOM / peak
    for (const c of channels) for (let i = 0; i < c.length; i++) c[i] *= g
  }
  return { channels, sampleRate: RENDER_SAMPLE_RATE, seconds: total, normalized, skippedInput }
}
