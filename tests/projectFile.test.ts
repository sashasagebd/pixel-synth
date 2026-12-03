import assert from 'node:assert/strict'
import { test } from 'node:test'
import { exportFileName, packProject, remapSamples, unpackProject, usedSampleIds } from '../src/io/projectFile.ts'
import { crc32, createZip, readZip, ZipError } from '../src/io/zip.ts'
import { addNote } from '../src/state/pattern.ts'
import { createEmptyProject, type DrumTrack, type Project } from '../src/state/project.ts'
import { parseProject } from '../src/state/projectIO.ts'
import { addTrack, setRowSource } from '../src/state/tracks.ts'

const bytes = (...xs: number[]) => new Uint8Array(xs)
const text = (s: string) => new TextEncoder().encode(s)

// --- zip ---

test('crc32 matches known values', () => {
  assert.equal(crc32(text('')), 0)
  assert.equal(crc32(text('123456789')), 0xcbf43926)
})

test('zip round-trips stored and compressed files with unicode names', async () => {
  const random = new Uint8Array(5000).map(() => Math.floor(Math.random() * 256)) // won't shrink: stored
  const repetitive = text('pixel '.repeat(2000)) // shrinks: deflated
  const entries = [
    { name: 'a.txt', data: text('hello') },
    { name: 'dir/random.bin', data: random },
    { name: 'samples/Ünïcødé ♪.wav', data: repetitive },
    { name: 'empty', data: new Uint8Array(0) },
  ]
  const zip = await createZip(entries)
  assert.ok(zip.length < random.length + repetitive.length, 'repetitive data should be compressed')
  const back = await readZip(zip)
  assert.deepEqual(back.map((e) => e.name), entries.map((e) => e.name))
  back.forEach((e, i) => assert.deepEqual(e.data, entries[i].data))
})

test('damaged zips are refused with a clear error', async () => {
  const zip = await createZip([{ name: 'a.txt', data: text('hello hello hello hello') }])
  await assert.rejects(readZip(bytes(1, 2, 3)), ZipError)
  await assert.rejects(readZip(zip.slice(0, zip.length - 30)), ZipError) // truncated
  const flipped = zip.slice()
  flipped[40] ^= 0xff // corrupt the data
  await assert.rejects(readZip(flipped), ZipError)
})

test('limits stop zip bombs and huge archives', async () => {
  const zip = await createZip([{ name: 'big', data: new Uint8Array(200_000) }]) // zeros compress to almost nothing
  assert.ok(zip.length < 2000)
  await assert.rejects(readZip(zip, { maxEntries: 10, maxTotalBytes: 100_000 }), /more data than allowed/)
  const many = await createZip(Array.from({ length: 12 }, (_, i) => ({ name: `f${i}`, data: text('x') })))
  await assert.rejects(readZip(many, { maxEntries: 10, maxTotalBytes: 1e9 }), /too many files/)
})

// --- project files ---

function projectWithSample(): Project {
  let p = createEmptyProject()
  p = addTrack(p, 'drum').project
  const kit = p.tracks[1] as DrumTrack
  p = setRowSource(p, kit.id, kit.rows[0].id, { kind: 'sample', sampleId: 'old-id' })
  p = { ...p, name: 'My Loop', tracks: p.tracks.map((t) => (t.id === kit.id ? addNote(t, kit.rows[0].note, 0, 24) : t)) }
  return p
}

test('a project with samples round-trips through a zip', async () => {
  const p = projectWithSample()
  assert.deepEqual([...usedSampleIds(p)], ['old-id'])
  const audio = new Uint8Array(1000).map((_, i) => i % 251)
  const zip = await packProject(p, [{ id: 'old-id', name: 'Boom: Hit!', type: 'audio/wav', bytes: audio }])
  const back = await unpackProject(zip)
  assert.deepEqual(parseProject(back.project), p)
  assert.equal(back.samples.length, 1)
  assert.equal(back.samples[0].file, 'samples/old-id-Boom_Hit.wav')
  assert.deepEqual(back.samples[0].bytes, audio)
})

test('kit rows are pointed at the imported sample ids', () => {
  const p = remapSamples(projectWithSample(), new Map([['old-id', 'new-id']]))
  assert.deepEqual([...usedSampleIds(p)], ['new-id'])
})

test('non-project zips, bad JSON and newer formats are refused', async () => {
  await assert.rejects(unpackProject(await createZip([{ name: 'readme.txt', data: text('hi') }])), /no project.json/)
  await assert.rejects(unpackProject(await createZip([{ name: 'project.json', data: text('{oops') }])), /valid JSON/)
  await assert.rejects(unpackProject(await createZip([{ name: 'project.json', data: text('{"format":"other"}') }])), /pixel-synth project/)
  const future = JSON.stringify({ format: 'pixel-synth-project', formatVersion: 99, project: {} })
  await assert.rejects(unpackProject(await createZip([{ name: 'project.json', data: text(future) }])), /newer version/)
})

test('a project zipped inside a folder still opens; missing sample files are skipped', async () => {
  const manifest = JSON.stringify({
    format: 'pixel-synth-project',
    formatVersion: 1,
    project: createEmptyProject(),
    samples: [{ id: 'a', name: 'A', type: 'audio/wav', file: 'samples/a.wav' }],
  })
  const back = await unpackProject(await createZip([{ name: 'My Loop/project.json', data: text(manifest) }]))
  assert.deepEqual(back.samples, [])
  assert.deepEqual(parseProject(back.project), createEmptyProject())
})

test('export file names are safe', () => {
  assert.equal(exportFileName('My Loop'), 'My Loop.pixelsynth.zip')
  assert.equal(exportFileName('a/b:c?'), 'abc.pixelsynth.zip')
  assert.equal(exportFileName('   '), 'project.pixelsynth.zip')
})
