// Fails the build if the gzipped JS+CSS in dist/ exceeds the budget.
// PROVISIONAL budget — DESIGN.md lists the real number as an open question.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const BUDGET_KB = Number(process.env.SIZE_BUDGET_KB ?? 100)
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
console.log(`\nTotal gzipped: ${totalKb.toFixed(1)} KB / budget ${BUDGET_KB} KB`)
if (totalKb > BUDGET_KB) {
  console.error('Bundle size budget exceeded.')
  process.exit(1)
}
