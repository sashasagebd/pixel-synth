// One shared requestAnimationFrame loop for everything that animates
// (meters, playheads, drag auto-scroll). Runs only while something listens.

const listeners = new Set<() => void>()
let raf = 0

function tick() {
  for (const fn of listeners) fn()
  raf = listeners.size > 0 ? requestAnimationFrame(tick) : 0
}

export function onFrame(fn: () => void): () => void {
  listeners.add(fn)
  if (!raf) raf = requestAnimationFrame(tick)
  return () => listeners.delete(fn)
}
