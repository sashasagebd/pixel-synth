/**
 * What the first load is made of: builds with source maps into a temporary
 * folder and splits the entry bundle by source file (gzipped size estimated
 * from each file's share). Run `npm run size:report` before deciding what to
 * load on demand. Uses source-map-js, which comes with Vite (via PostCSS).
 */
import { execSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { SourceMapConsumer } = require('source-map-js')

const out = mkdtempSync(join(tmpdir(), 'px-size-'))
execSync(`npx vite build --sourcemap --outDir ${out} --emptyOutDir`, { stdio: 'ignore' })
const dir = join(out, 'assets')
const file = readdirSync(dir).find((f) => /^index-.*\.js$/.test(f))
const code = readFileSync(`${dir}/${file}`, 'utf8')
const map = new SourceMapConsumer(JSON.parse(readFileSync(`${dir}/${file}.map`, 'utf8')))
const lines = code.split('\n')
const bySource = new Map()
let prev = null
const add = (src, text) => bySource.set(src, (bySource.get(src) ?? '') + text)
const all = []
map.eachMapping((m) => all.push(m))
all.sort((a, b) => a.generatedLine - b.generatedLine || a.generatedColumn - b.generatedColumn)
for (let i = 0; i < all.length; i++) {
  const m = all[i], n = all[i + 1]
  const line = lines[m.generatedLine - 1]
  const end = n && n.generatedLine === m.generatedLine ? n.generatedColumn : line.length
  add(m.source ?? '(none)', line.slice(m.generatedColumn, end))
}
const total = gzipSync(code).length
const rawTotal = code.length
const group = (s) => {
  s = s.replace(/^.*node_modules\//, 'node_modules/').replace(/^\.\.\//g, '')
  if (s.startsWith('node_modules/')) return s.split('/').slice(0, s.split('/')[1].startsWith('@') ? 3 : 2).join('/')
  return s.replace(/^.*?src\//, 'src/')
}
const g = new Map()
for (const [s, text] of bySource) g.set(group(s), (g.get(group(s)) ?? 0) + text.length)
const rows = [...g].sort((a, b) => b[1] - a[1])
console.log(`First-load entry ${file}: ${(rawTotal / 1024).toFixed(1)} KB raw, ${(total / 1024).toFixed(1)} KB gz (shares below: gz estimated by share of raw)`)
for (const [s, n] of rows.slice(0, 40)) console.log(`${((n / rawTotal) * total / 1024).toFixed(1).padStart(6)} KB  ${(100 * n / rawTotal).toFixed(1).padStart(5)}%  ${s}`)
rmSync(out, { recursive: true, force: true })
