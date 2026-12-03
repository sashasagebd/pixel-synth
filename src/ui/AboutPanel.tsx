// ABOUT window: what this is, which build, and credits for everything it
// ships that someone else made. Loaded on demand; the license texts are
// static files in public/licenses/, fetched only when shown.

import { useState } from 'react'
import './about.css'

type License = { name: string; file: string }

const OFL: License = { name: 'SIL OPEN FONT LICENSE 1.1', file: 'OFL-1.1.txt' }
const LGPL: License = { name: 'GNU LGPL 3.0', file: 'LGPL-3.0.txt' }
const GPL: License = { name: 'GNU GPL 3.0', file: 'GPL-3.0.txt' }
const MIT: License = { name: 'MIT LICENSE', file: 'React-MIT.txt' }

type Credit = { what: string; who: string; link?: string }
type Group = { title: string; note?: string; credits: Credit[]; licenses: License[] }

const GROUPS: Group[] = [
  {
    title: 'FONTS',
    credits: [
      { what: 'Silkscreen', who: '© 2001 The Silkscreen Project Authors', link: 'https://github.com/googlefonts/silkscreen' },
      { what: 'Departure Mono', who: '© 2022–2024 Helena Zhang', link: 'https://departuremono.com' },
      { what: 'Pixelify Sans', who: '© 2021 The Pixelify Sans Project Authors', link: 'https://github.com/eifetx/Pixelify-Sans' },
      { what: 'Press Start 2P', who: '© 2012 The Press Start 2P Project Authors (cody@zone38.net), with Reserved Font Name "Press Start 2P"' },
      { what: 'VT323', who: '© 2011 The VT323 Project Authors (peter.hull@oikoi.com)' },
      { what: 'Tiny5', who: '© 2022–2024 The Tiny5 Project Authors', link: 'https://github.com/Gissio/font_tiny5' },
      { what: 'Jersey 10', who: '© 2023 The Soft Type Project Authors', link: 'https://github.com/scfried/soft-type-jersey' },
      { what: 'Handjet', who: '© 2018 The Handjet Project Authors', link: 'https://github.com/rosettatype/Handjet' },
    ],
    licenses: [OFL],
  },
  {
    title: 'PALETTES',
    note: 'The other palettes were made for pixel-synth.',
    credits: [{ what: 'Sweetie 16', who: 'by GrafxKid', link: 'https://lospec.com/palette-list/sweetie-16' }],
    licenses: [],
  },
  {
    title: 'MP3 EXPORT',
    note: 'Uses LAME, as a separate file loaded only when exporting MP3. Source code at the links.',
    credits: [
      { what: 'LAME', who: 'The LAME Project', link: 'https://lame.sourceforge.io' },
      { what: 'lamejs', who: 'JavaScript port of LAME', link: 'https://github.com/shijinyu/lamejs' },
    ],
    licenses: [LGPL, GPL],
  },
  {
    title: 'CODE',
    credits: [{ what: 'React', who: '© Meta Platforms, Inc. and affiliates', link: 'https://react.dev' }],
    licenses: [MIT],
  },
]

function LicenseText({ license }: { license: License }) {
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState(false)
  const [open, setOpen] = useState(false)

  const toggle = () => {
    setOpen(!open)
    if (text !== null) return
    setError(false)
    fetch(`/licenses/${license.file}`)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then(setText, () => setError(true))
  }

  return (
    <>
      <button className="seq-btn" aria-pressed={open} aria-expanded={open} onClick={toggle}>
        {license.name}
      </button>
      {open &&
        (error ? (
          <p className="about-error">Couldn't load the license text. Check your connection and try again.</p>
        ) : (
          <pre className="about-license">{text ?? 'Loading...'}</pre>
        ))}
    </>
  )
}

export function AboutPanel() {
  return (
    <div className="about">
      <h3>PIXEL-SYNTH</h3>
      <p>Synth, drum machine and step sequencer in the browser.</p>
      <p className="hint">
        BUILD {__BUILD__.commit} · {__BUILD__.date}
        <br />© {__BUILD__.date.slice(0, 4)} Sasha. All rights reserved.
      </p>
      {GROUPS.map((g) => (
        <section key={g.title} className="about-group">
          <h3>{g.title}</h3>
          {g.note && <p className="hint">{g.note}</p>}
          <ul>
            {g.credits.map((c) => (
              <li key={c.what}>
                {c.link ? (
                  <a href={c.link} target="_blank" rel="noreferrer">
                    {c.what}
                  </a>
                ) : (
                  c.what
                )}{' '}
                <span className="hint">{c.who}</span>
              </li>
            ))}
          </ul>
          {g.licenses.map((l) => (
            <LicenseText key={l.file} license={l} />
          ))}
        </section>
      ))}
    </div>
  )
}
