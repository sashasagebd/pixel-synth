import { FONTS, PALETTES, type FontOption, type Palette } from './themes'

export type ThemeChoice = { palette: string; font: string }

export const DEFAULT_THEME: ThemeChoice = { palette: 'Sweetie 16', font: 'Silkscreen' }

const STORAGE_KEY = 'px-theme'

export function loadThemeChoice(): ThemeChoice {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (PALETTES.some((p) => p.name === v?.palette) && FONTS.some((f) => f.name === v?.font)) return v
  } catch {
    /* first visit or bad data */
  }
  return DEFAULT_THEME
}

export function saveThemeChoice(choice: ThemeChoice) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(choice))
}

function applyPalette(p: Palette) {
  const root = document.documentElement.style
  for (const [k, v] of Object.entries(p.colors)) root.setProperty(`--px-${k}`, v)
  p.tracks.forEach((c, i) => root.setProperty(`--px-track-${i}`, c))
  document.documentElement.style.colorScheme = p.name === 'Paper' ? 'light' : 'dark'
}

let fontRequest = 0

async function applyFont(f: FontOption) {
  const request = ++fontRequest
  try {
    await f.load?.()
    await document.fonts.load(`${f.size}px ${f.family}`)
  } catch {
    /* fall back to whatever is loaded; the stack ends in monospace */
  }
  if (request !== fontRequest) return // a newer choice won the race
  const root = document.documentElement.style
  root.setProperty('--px-font', `${f.family}, monospace`)
  root.setProperty('--px-font-size', `${f.size}px`)
}

export function applyTheme(choice: ThemeChoice) {
  applyPalette(PALETTES.find((p) => p.name === choice.palette) ?? PALETTES[0])
  void applyFont(FONTS.find((f) => f.name === choice.font) ?? FONTS[0])
}
