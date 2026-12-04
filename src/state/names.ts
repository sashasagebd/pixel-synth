/** Plain names of settings, for undo steps and automation lanes. */

import type { SynthParams } from './sound.ts'

export const FX_NAMES: Record<string, string> = {
  delaySteps: 'DELAY TIME',
  delayFeedback: 'DELAY FEEDBACK',
  delayTone: 'DELAY TONE',
  reverbDecay: 'REVERB SIZE',
  reverbTone: 'REVERB TONE',
}

export const SEND_NAMES: Record<string, string> = { delay: 'DELAY SEND', reverb: 'REVERB SEND' }

export const EQ_NAMES: Record<string, string> = { low: 'LOW EQ', mid: 'MID EQ', midFreq: 'MID FREQ', high: 'HIGH EQ' }

export const SYNTH_NAMES: Record<keyof SynthParams, string> = {
  engine: 'ENGINE',
  wave: 'WAVE',
  fmWave: 'MOD WAVE',
  mono: 'MONO',
  octave: 'OCTAVE',
  detune: 'DETUNE',
  cutoff: 'CUTOFF',
  resonance: 'RESONANCE',
  envAmount: 'FILTER ENV',
  fAttack: 'FILTER ATTACK',
  fDecay: 'FILTER DECAY',
  fSustain: 'FILTER SUSTAIN',
  fRelease: 'FILTER RELEASE',
  attack: 'ATTACK',
  decay: 'DECAY',
  sustain: 'SUSTAIN',
  release: 'RELEASE',
  drive: 'DRIVE',
  glide: 'GLIDE',
  ratio: 'RATIO',
  fine: 'FINE',
  amount: 'FM AMOUNT',
  vel: 'FM VELOCITY',
  mAttack: 'FM ATTACK',
  mDecay: 'FM DECAY',
  mSustain: 'FM SUSTAIN',
  mRelease: 'FM RELEASE',
  lfoWave: 'LFO WAVE',
  lfoTarget: 'LFO TARGET',
  lfoSync: 'LFO SYNC',
  lfoTrig: 'LFO TRIG',
  lfoDepth: 'LFO DEPTH',
  lfoRate: 'LFO RATE',
  lfoDiv: 'LFO RATE',
  sampleId: 'SAMPLE',
  smpLoop: 'LOOP',
  root: 'ROOT NOTE',
  smpFine: 'SAMPLE FINE',
  smpStart: 'SAMPLE START',
  loopStart: 'LOOP START',
  loopEnd: 'LOOP END',
}
