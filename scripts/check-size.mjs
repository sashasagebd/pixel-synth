// Bundle size check (gzipped JS + CSS). What counts is the FIRST LOAD: the
// entry and everything it statically imports. Files loaded on demand (MP3
// encoder, alternative fonts, dev tools) are listed separately and don't
// count. Warns above the soft budget, fails above the hard cap.
// See "Performance and latency" in DESIGN.md.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const BUDGET_KB = Number(process.env.SIZE_BUDGET_KB ?? 140) // soft: warn (raised from 125 on 2026-12-03)
const HARD_CAP_KB = Number(process.env.SIZE_HARD_CAP_KB ?? 150) // hard: fail

const manifest = JSON.parse(readFileSync('dist/.vite/manifest.json', 'utf8'))
const gz = (file) => gzipSync(readFileSync(join('dist', file))).length
const kb = (n) => (n / 1024).toFixed(1)

// Walk static imports from the entry: that's what the first load needs.
const initial = new Set()
const visit = (key) => {
  const chunk = manifest[key]
  if (!chunk || initial.has(chunk.file)) return
  initial.add(chunk.file)
  for (const css of chunk.css ?? []) initial.add(css)
  for (const imp of chunk.imports ?? []) visit(imp)
}
for (const [key, chunk] of Object.entries(manifest)) if (chunk.isEntry) visit(key)

const all = new Set(Object.values(manifest).flatMap((c) => [c.file, ...(c.css ?? [])]).filter((f) => /\.(js|css)$/.test(f)))
const onDemand = [...all].filter((f) => !initial.has(f))

let total = 0
console.log('First load:')
for (const f of [...initial].filter((f) => /\.(js|css)$/.test(f)).sort()) {
  const n = gz(f)
  total += n
  console.log(`  ${f.padEnd(44)} ${kb(n).padStart(6)} KB gz`)
}
const later = onDemand.reduce((s, f) => s + gz(f), 0)
console.log(`On demand (not counted): ${onDemand.length} files, ${kb(later)} KB gz (MP3 encoder, alternative fonts, ...)`)
console.log(`\nFirst load gzipped: ${kb(total)} KB (soft budget ${BUDGET_KB} KB, hard cap ${HARD_CAP_KB} KB)`)
if (total / 1024 > HARD_CAP_KB) {
  console.error('Over the hard cap: time for the size-saving options in DESIGN.md.')
  process.exit(1)
}
if (total / 1024 > BUDGET_KB) console.warn('Warning: over the soft budget.')
