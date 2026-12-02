// Developer-only note input from the computer keyboard (not a v1 user feature).
// Only wired up when import.meta.env.DEV is true, so it is tree-shaken from builds.

const KEY_TO_OFFSET: Record<string, number> = {
  a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12,
}

export function attachComputerKeyboard(
  baseNote: number,
  onNoteOn: (note: number) => void,
  onNoteOff: (note: number) => void,
): () => void {
  const down = (e: KeyboardEvent) => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return
    const off = KEY_TO_OFFSET[e.key.toLowerCase()]
    if (off !== undefined) onNoteOn(baseNote + off)
  }
  const up = (e: KeyboardEvent) => {
    const off = KEY_TO_OFFSET[e.key.toLowerCase()]
    if (off !== undefined) onNoteOff(baseNote + off)
  }
  window.addEventListener('keydown', down)
  window.addEventListener('keyup', up)
  return () => {
    window.removeEventListener('keydown', down)
    window.removeEventListener('keyup', up)
  }
}
