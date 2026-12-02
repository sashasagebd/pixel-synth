import './dev.css'
// Dev-only palette/font switcher plus a specimen panel showing the style on
// sequencer-like UI. Arrow keys: ←/→ palette, ↑/↓ font. Choice persists.

import { useEffect, useState } from 'react'
import { FONTS, PALETTES } from './styleOptions'

const STORAGE_KEY = 'px-dev-style'

function load(): { p: number; f: number } {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '')
    if (typeof v.p === 'number' && typeof v.f === 'number') return v
  } catch {
    /* first run */
  }
  return { p: 0, f: 0 }
}

const wrap = (i: number, n: number) => (i + n) % n

export default function StylePicker() {
  const [{ p, f }, setSel] = useState(load)
  const palette = PALETTES[p]
  const font = FONTS[f]

  useEffect(() => {
    const root = document.documentElement.style
    for (const [k, v] of Object.entries(palette.colors)) root.setProperty(`--px-${k}`, v)
    root.setProperty('--px-font', `${font.family}, monospace`)
    root.setProperty('--px-font-size', `${font.size}px`)
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ p, f }))
  }, [p, f, palette, font])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
      if (!step) return
      e.preventDefault()
      setSel((s) => ({ p: wrap(s.p + step[0], PALETTES.length), f: wrap(s.f + step[1], FONTS.length) }))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const cycle = (dp: number, df: number) =>
    setSel((s) => ({ p: wrap(s.p + dp, PALETTES.length), f: wrap(s.f + df, FONTS.length) }))

  return (
    <>
      <Specimen />
      <aside className="panel dev-picker">
        <div className="dev-row">
          <button className="px-button" onClick={() => cycle(-1, 0)}>{'<'}</button>
          <div className="dev-label">
            <strong>
              {p + 1}/{PALETTES.length} {palette.name}
            </strong>
            <small>{palette.note} · ←/→</small>
          </div>
          <button className="px-button" onClick={() => cycle(1, 0)}>{'>'}</button>
        </div>
        <div className="dev-swatches">
          {Object.entries(palette.colors).map(([k, v]) => (
            <span key={k} title={`${k} ${v}`} style={{ background: v }} />
          ))}
        </div>
        <div className="dev-row">
          <button className="px-button" onClick={() => cycle(0, -1)}>{'<'}</button>
          <div className="dev-label">
            <strong>
              {f + 1}/{FONTS.length} {font.name}
            </strong>
            <small>
              {font.note} · {font.size}px · ↑/↓
            </small>
          </div>
          <button className="px-button" onClick={() => cycle(0, 1)}>{'>'}</button>
        </div>
      </aside>
    </>
  )
}

/** Mock sequencer UI so palettes and fonts can be judged in context. */
function Specimen() {
  const pattern = [
    { name: 'KICK', steps: 'x...x...x...x...' },
    { name: 'SNARE', steps: '....x.......x..x' },
    { name: 'HAT', steps: 'x.x.x.x.x.x.x.xx' },
    { name: 'BASS', steps: 'x..x..x.x..x..x.' },
  ]
  const playhead = 6
  return (
    <section className="panel specimen">
      <div className="specimen-transport">
        <span className="specimen-chip">▶ PLAY</span>
        <span>BPM 120</span>
        <span>STEP 16N</span>
        <span>CUTOFF 2400 Hz</span>
        <span className="specimen-dim">RES 4.0</span>
      </div>
      <div className="specimen-grid">
        {pattern.map((t) => (
          <div key={t.name} className="specimen-track">
            <span className="specimen-name">{t.name}</span>
            {[...t.steps].map((c, i) => (
              <span
                key={i}
                className={[
                  'specimen-step',
                  c === 'x' && 'on',
                  i === playhead && 'playhead',
                  i % 4 === 0 && 'beat',
                ]
                  .filter(Boolean)
                  .join(' ')}
              />
            ))}
          </div>
        ))}
      </div>
      <p className="specimen-text">
        The quick brown fox jumps over the lazy dog. 0123456789
        <br />
        <span className="specimen-dim">Samples: 3.2 MB of 512 MB used · Track 4/16 · Export .zip</span>
      </p>
      <div className="specimen-status">
        <span style={{ color: 'var(--px-green)' }}>■ MIDI OK</span>
        <span style={{ color: 'var(--px-yellow)' }}>■ CPU 62%</span>
        <span style={{ color: 'var(--px-red)' }}>■ CLIP</span>
        <span style={{ color: 'var(--px-accent-2)' }}>■ REC</span>
      </div>
    </section>
  )
}
