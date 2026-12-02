// Palettes and fonts the user can choose from in Settings.
// Sweetie 16 + Silkscreen are the defaults and match the values in
// styles/pixel.css. Other fonts are lazy-loaded only when selected.

export type Palette = {
  name: string
  note: string
  /** Eight colors for tracks (see TRACK_COLORS), readable on this palette's backgrounds. */
  tracks: string[]
  colors: {
    bg: string
    'bg-2': string
    fg: string
    dim: string
    accent: string
    'accent-2': string
    green: string
    yellow: string
    red: string
    shadow: string
    'key-white': string
    'key-black': string
  }
}

export const PALETTES: Palette[] = [
  {
    name: 'Sweetie 16',
    note: 'Lospec classic, cool navy base',
    tracks: ['#41a6f6', '#ef7d57', '#38b764', '#ffcd75', '#b13e53', '#a7f070', '#73eff7', '#94b0c2'],
    colors: {
      bg: '#1a1c2c', 'bg-2': '#333c57', fg: '#f4f4f4', dim: '#94b0c2',
      accent: '#41a6f6', 'accent-2': '#ef7d57',
      green: '#38b764', yellow: '#ffcd75', red: '#b13e53',
      shadow: '#000000', 'key-white': '#f4f4f4', 'key-black': '#1a1c2c',
    },
  },
  {
    name: 'Warm hardware',
    note: 'beige gear, amber displays',
    tracks: ['#ff9a3c', '#6fb3b8', '#8fbf5a', '#ffcc4d', '#e2543a', '#c98bb9', '#d8b27a', '#9fd3c7'],
    colors: {
      bg: '#2b2118', 'bg-2': '#4a3a2a', fg: '#f2e6c9', dim: '#b8a588',
      accent: '#ff9a3c', 'accent-2': '#6fb3b8',
      green: '#8fbf5a', yellow: '#ffcc4d', red: '#e2543a',
      shadow: '#120c07', 'key-white': '#f2e6c9', 'key-black': '#2b2118',
    },
  },
  {
    name: 'Neon night',
    note: 'near-black, hot pink + cyan',
    tracks: ['#ff3ea5', '#2de2e6', '#f9f871', '#9b5de5', '#00f5a0', '#ff8c42', '#4cc9f0', '#e8e6ff'],
    colors: {
      bg: '#0d0b1a', 'bg-2': '#241d3b', fg: '#e8e6ff', dim: '#8a84b8',
      accent: '#ff3ea5', 'accent-2': '#2de2e6',
      green: '#2de2e6', yellow: '#f9f871', red: '#ff3ea5',
      shadow: '#000000', 'key-white': '#e8e6ff', 'key-black': '#0d0b1a',
    },
  },
  {
    name: 'Mono + accent',
    note: 'grays, one yellow',
    tracks: ['#ffd23f', '#e6e6e6', '#b0b0b0', '#8a8a8a', '#ffe58a', '#cfcfcf', '#9c9c9c', '#f2b705'],
    colors: {
      bg: '#141414', 'bg-2': '#2a2a2a', fg: '#e6e6e6', dim: '#8a8a8a',
      accent: '#ffd23f', 'accent-2': '#e6e6e6',
      green: '#6a6a6a', yellow: '#b0b0b0', red: '#ffd23f',
      shadow: '#000000', 'key-white': '#e6e6e6', 'key-black': '#141414',
    },
  },
  {
    name: 'Paper',
    note: 'light theme, ink on cream',
    tracks: ['#d9472b', '#2b5fa8', '#3f8f4a', '#d9a02b', '#7b3fa8', '#2b8fa8', '#a85c2b', '#5c5c5c'],
    colors: {
      bg: '#f2ead8', 'bg-2': '#e0d4b8', fg: '#2b2b2b', dim: '#7a6f5c',
      accent: '#d9472b', 'accent-2': '#2b5fa8',
      green: '#3f8f4a', yellow: '#d9a02b', red: '#c03a2b',
      shadow: '#2b2b2b', 'key-white': '#fbf7ee', 'key-black': '#2b2b2b',
    },
  },
  {
    name: 'Forest',
    note: 'deep greens, lime + orange',
    tracks: ['#a8d84e', '#e8a33d', '#5bb35b', '#e8d04d', '#d9574a', '#6fc2b0', '#c79a6b', '#e4f0d0'],
    colors: {
      bg: '#142018', 'bg-2': '#23382a', fg: '#e4f0d0', dim: '#8fae86',
      accent: '#a8d84e', 'accent-2': '#e8a33d',
      green: '#5bb35b', yellow: '#e8d04d', red: '#d9574a',
      shadow: '#050a06', 'key-white': '#e4f0d0', 'key-black': '#142018',
    },
  },
  {
    name: 'Dusk',
    note: 'purple sky, sunset orange',
    tracks: ['#ff7b54', '#ffb26b', '#6cc5a1', '#ffd56b', '#e84a5f', '#a78bfa', '#f7a1c4', '#ffe8d6'],
    colors: {
      bg: '#2a1b3d', 'bg-2': '#44305c', fg: '#ffe8d6', dim: '#b493b0',
      accent: '#ff7b54', 'accent-2': '#ffb26b',
      green: '#6cc5a1', yellow: '#ffd56b', red: '#e84a5f',
      shadow: '#120a1c', 'key-white': '#ffe8d6', 'key-black': '#2a1b3d',
    },
  },
  {
    name: 'Arctic',
    note: 'ice blue, cyan + violet',
    tracks: ['#5ce1e6', '#a29bfe', '#5ce1a0', '#f5e663', '#ff6b81', '#74b9ff', '#ffeaa7', '#eaf6ff'],
    colors: {
      bg: '#0f1c26', 'bg-2': '#1f3445', fg: '#eaf6ff', dim: '#7fa3b8',
      accent: '#5ce1e6', 'accent-2': '#a29bfe',
      green: '#5ce1a0', yellow: '#f5e663', red: '#ff6b81',
      shadow: '#050a0f', 'key-white': '#eaf6ff', 'key-black': '#0f1c26',
    },
  },
]

export type FontOption = {
  name: string
  family: string
  size: number // base px size; pixel fonts are crispest at multiples of their grid
  note: string
  /** Loads the font's CSS. Omitted for the default font, which ships in pixel.css. */
  load?: () => Promise<unknown>
}

export const FONTS: FontOption[] = [
  { name: 'Silkscreen', family: "'Silkscreen'", size: 16, note: 'tiny caps, very blocky' },
  { name: 'Departure Mono', family: "'Departure Mono'", size: 11, note: 'mono, 11px grid, readable', load: () => import('./fonts/departure-mono.css') },
  { name: 'Pixelify Sans', family: "'Pixelify Sans'", size: 16, note: 'proportional, friendly', load: () => import('@fontsource/pixelify-sans/latin-400.css') },
  { name: 'Press Start 2P', family: "'Press Start 2P'", size: 8, note: 'chunky 8x8, wide', load: () => import('@fontsource/press-start-2p/latin-400.css') },
  { name: 'VT323', family: "'VT323'", size: 20, note: 'terminal / DOS feel', load: () => import('@fontsource/vt323/latin-400.css') },
  { name: 'Tiny5', family: "'Tiny5'", size: 16, note: 'tiny 5px caps, compact', load: () => import('@fontsource/tiny5/latin-400.css') },
  { name: 'Jersey 10', family: "'Jersey 10'", size: 20, note: 'condensed, sporty', load: () => import('@fontsource/jersey-10/latin-400.css') },
  { name: 'Handjet', family: "'Handjet'", size: 20, note: 'dot-matrix / LED', load: () => import('@fontsource/handjet/latin-400.css') },
]
