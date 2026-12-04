import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ALL_INPUTS, MidiInput, type MidiEvent, parseMidiMessage } from '../src/midi/midi.ts'

const msg = (...bytes: number[]) => parseMidiMessage(new Uint8Array(bytes))

test('parses note on/off on any channel', () => {
  assert.deepEqual(msg(0x90, 60, 127), { type: 'noteon', note: 60, velocity: 1 })
  assert.deepEqual(msg(0x93, 61, 64), { type: 'noteon', note: 61, velocity: 64 / 127 })
  assert.deepEqual(msg(0x80, 60, 40), { type: 'noteoff', note: 60 })
})

test('note-on with velocity 0 is a note-off', () => {
  assert.deepEqual(msg(0x90, 60, 0), { type: 'noteoff', note: 60 })
})

test('parses sustain and all-notes-off controllers', () => {
  assert.deepEqual(msg(0xb0, 64, 127), { type: 'sustain', on: true })
  assert.deepEqual(msg(0xb0, 64, 63), { type: 'sustain', on: false })
  assert.deepEqual(msg(0xb0, 123, 0), { type: 'allnotesoff' })
  assert.deepEqual(msg(0xb0, 120, 0), { type: 'allnotesoff' })
})

test('ignores other messages; controllers pass through for knob learn', () => {
  assert.deepEqual(msg(0xb0, 1, 50), { type: 'cc', channel: 0, cc: 1, value: 50 }) // mod wheel (Milestone 22)
  assert.equal(msg(0xb0, 121, 0), null) // reset controllers: a channel mode message
  assert.equal(msg(0xe0, 0, 64), null) // pitch bend
  assert.equal(msg(0xf8), null) // clock
})

// --- Device handling with a fake MIDIAccess ---

type FakeInput = {
  id: string
  name: string
  state: 'connected' | 'disconnected'
  onmidimessage: ((e: { data: Uint8Array }) => void) | null
}

async function setup(...names: string[]) {
  const inputs = new Map<string, FakeInput>(
    names.map((n) => [n, { id: n, name: n, state: 'connected', onmidimessage: null }]),
  )
  const access = { inputs, onstatechange: null as null | (() => void) }
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { requestMIDIAccess: async () => access },
  })
  const midi = await MidiInput.request()
  const events: MidiEvent[] = []
  midi.subscribe((e) => events.push(e))
  const send = (id: string, ...bytes: number[]) =>
    inputs.get(id)!.onmidimessage?.({ data: new Uint8Array(bytes) })
  const unplug = (id: string) => {
    inputs.get(id)!.state = 'disconnected'
    access.onstatechange?.()
  }
  // Chrome drops unplugged ports from `inputs` entirely.
  const unplugAndRemove = (id: string) => {
    inputs.get(id)!.state = 'disconnected'
    inputs.delete(id)
    access.onstatechange?.()
  }
  const replug = (id: string) => {
    inputs.set(id, { id, name: id, state: 'connected', onmidimessage: null })
    access.onstatechange?.()
  }
  return { midi, inputs, events, send, unplug, unplugAndRemove, replug }
}

test('listens to all connected inputs by default', async () => {
  const { midi, events, send } = await setup('A', 'B')
  assert.equal(midi.selectedId, ALL_INPUTS)
  send('A', 0x90, 60, 100)
  send('B', 0x90, 62, 100)
  assert.deepEqual(events.map((e) => e.type === 'noteon' && e.note), [60, 62])
})

test('selecting one input ignores the others and releases held notes', async () => {
  const { midi, events, send } = await setup('A', 'B')
  midi.select('B')
  assert.deepEqual(events, [{ type: 'allnotesoff' }])
  send('A', 0x90, 60, 100)
  send('B', 0x90, 62, 100)
  assert.deepEqual(events.slice(1), [{ type: 'noteon', note: 62, velocity: 100 / 127 }])
})

test('unplugging an active input releases all notes and updates the list', async () => {
  const { midi, events, unplug } = await setup('A', 'B')
  const lists: string[][] = []
  midi.subscribeDevices((d) => lists.push(d.map((x) => x.name)))
  unplug('A')
  assert.deepEqual(events, [{ type: 'allnotesoff' }])
  assert.deepEqual(lists, [['B']])
})

test('unplugging releases notes even when the port leaves the input list (Chrome)', async () => {
  const { midi, events, unplugAndRemove } = await setup('A', 'B')
  const lists: string[][] = []
  midi.subscribeDevices((d) => lists.push(d.map((x) => x.name)))
  unplugAndRemove('A')
  assert.deepEqual(events, [{ type: 'allnotesoff' }])
  assert.deepEqual(lists, [['B']])
})

test('a replugged device plays again', async () => {
  const { events, send, unplugAndRemove, replug } = await setup('A')
  unplugAndRemove('A')
  replug('A')
  send('A', 0x90, 60, 127)
  assert.deepEqual(events, [{ type: 'allnotesoff' }, { type: 'noteon', note: 60, velocity: 1 }])
})

test('reports a clear error when Web MIDI is missing', async () => {
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} })
  await assert.rejects(MidiInput.request(), /not supported/)
})
