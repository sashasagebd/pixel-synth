// Checks the gzipped JS+CSS in dist/: warns above the soft budget, fails above
// the hard cap. See "Performance and latency" in DESIGN.md.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const BUDGET_KB = Number(process.env.SIZE_BUDGET_KB ?? 100) // soft: warn
const HARD_CAP_KB = Number(process.env.SIZE_HARD_CAP_KB ?? 150) // hard: fail
const dir = 'dist/assets'

let total = 0
const rows = []
for (const name of readdirSync(dir)) {
  if (!/\.(js|css)$/.test(name)) continue
  const buf = readFileSync(join(dir, name))
  const gz = gzipSync(buf).length
  total += gz
  rows.push([name, (statSync(join(dir, name)).size / 1024).toFixed(1), (gz / 1024).toFixed(1)])
}

for (const [n, raw, gz] of rows) console.log(`${n.padEnd(40)} ${raw.padStart(7)} KB  ${gz.padStart(6)} KB gz`)
const totalKb = total / 1024
console.log(`\nTotal gzipped: ${totalKb.toFixed(1)} KB (soft budget ${BUDGET_KB} KB, hard cap ${HARD_CAP_KB} KB)`)
if (totalKb > HARD_CAP_KB) {
  console.error('Over the hard cap: time for the size-saving options in DESIGN.md.')
  process.exit(1)
}
if (totalKb > BUDGET_KB) console.warn('Warning: over the soft budget.')
