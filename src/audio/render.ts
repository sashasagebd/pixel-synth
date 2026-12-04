/**
 * Offline export: plays the project into an OfflineAudioContext (faster than
 * real time, silently) with the same instruments, samples, effects and mix
 * as live playback. Live input can't be rendered (nothing to play from); a
 * recorded input would be stored audio and render like any sample.
 */

import type { Project, Track } from '../state/project'
import { isAudible } from '../state/tracks'
import { createLimiter, limiterWorkletUrl } from './engine'
import { SharedFx } from './fx'
import { renderSeconds } from './renderPlan'
import { SampleBank } from './sampleBank'
import { Clock, notesInRange, noteTiming, secondsPerTick } from './scheduler'
import { TrackRack } from './tracks'
import meterWorkletUrl from './worklets/meter.worklet.ts?worker&url'

export const RENDER_SAMPLE_RATE = 44100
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

/** Stem export (Milestone 16): one stereo recording per heard track. */
export type StemsResult = Omit<RenderResult, 'channels'> & { stems: { track: Track; channels: Float32Array[] }[] }

type Options = { loops: number; tail: number; onProgress?: (fraction: number) => void }


/** The whole mix, through the master limiter if it's on. Turned down to fit if it still peaks over full scale. */
export async function renderProject(project: Project, { loops, tail, onProgress }: Options): Promise<RenderResult> {
  const skippedInput = project.tracks.some((t) => t.kind === 'input')
  const p: Project = { ...project, tracks: project.tracks.filter((t) => t.kind !== 'input') }
  const { music, total } = renderSeconds(p, loops, tail)
  const channels = await renderGraph(p, music, total, p.limiter, onProgress)
  const normalized = fitAll([channels])
  return { channels, sampleRate: RENDER_SAMPLE_RATE, seconds: total, normalized, skippedInput }
}

/**
 * Each heard track on its own (mute and solo decide which), with its own
 * delay and reverb and the master fader, but no limiter, so the stems add up
 * to the mix. All the same length; turned down together if any would clip.
 */
export async function renderStems(project: Project, { loops, tail, onProgress }: Options): Promise<StemsResult> {
  const skippedInput = project.tracks.some((t) => t.kind === 'input')
  const p: Project = { ...project, tracks: project.tracks.filter((t) => t.kind !== 'input') }
  const { music, total } = renderSeconds(p, loops, tail) // the whole project's length, for every stem
  const heard = p.tracks.filter((t) => isAudible(p, t))
  const stems: StemsResult['stems'] = []
  for (const [i, track] of heard.entries()) {
    const alone: Project = { ...p, tracks: [{ ...track, muted: false, solo: false }] }
    const channels = await renderGraph(alone, music, total, false, (f) => onProgress?.((i + f) / heard.length))
    stems.push({ track, channels })
  }
  onProgress?.(1)
  const normalized = fitAll(stems.map((s) => s.channels))
  return { stems, sampleRate: RENDER_SAMPLE_RATE, seconds: total, normalized, skippedInput }
}

/** If anything peaks over full scale, turns everything down by the same amount to just under it. */
function fitAll(recordings: Float32Array[][]): boolean {
  let peak = 0
  for (const r of recordings) for (const c of r) for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]))
  if (peak <= 1) return false
  const g = HEADROOM / peak
  for (const r of recordings) for (const c of r) for (let i = 0; i < c.length; i++) c[i] *= g
  return true
}

/** Plays `p` into an offline context: `music` seconds of notes, `total` with the tail. */
async function renderGraph(p: Project, music: number, total: number, limiter: boolean, onProgress?: (fraction: number) => void): Promise<Float32Array[]> {
  const length = Math.max(1, Math.ceil(total * RENDER_SAMPLE_RATE))
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length, sampleRate: RENDER_SAMPLE_RATE })
  // Channel meters are part of the graph (unused here); the limiter as in playback.
  await Promise.all([ctx.audioWorklet.addModule(meterWorkletUrl), ctx.audioWorklet.addModule(limiterWorkletUrl)])
  const master = new GainNode(ctx, { gain: p.master }) // the Mixer's MASTER fader, as in playback
  // The limiter delays everything by ~1 ms, also when off; skip it for stems so they line up exactly.
  if (limiter) master.connect(createLimiter(ctx, true)).connect(ctx.destination)
  else master.connect(ctx.destination)
  const fx = new SharedFx(ctx, master)
  const bank = new SampleBank(ctx)
  const rack = new TrackRack(ctx, master, fx, bank)
  rack.setGrid(0, p.bpm) // bar 1 at the start, for synced LFOs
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
  return [buffer.getChannelData(0), buffer.getChannelData(1)].map((c) => new Float32Array(c))
}
