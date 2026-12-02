/**
 * Snap-grid geometry. Windows sit on a grid of CELL-pixel cells and float up
 * to fill gaps ("gravity"). Pure functions, no DOM.
 */

export const CELL = 8 // px

export type Rect = { x: number; y: number; w: number; h: number }

export function collides(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

export function bottom(rects: readonly Rect[]): number {
  return rects.reduce((m, r) => Math.max(m, r.y + r.h), 0)
}

/** The highest y (scanning down from `from`) where `item` overlaps nothing in `placed`. */
function dropY(item: Rect, placed: readonly Rect[], from = 0): number {
  let y = from
  for (;;) {
    const hits = placed.filter((p) => collides({ ...item, y }, p))
    if (hits.length === 0) return y
    y = bottom(hits) // nothing between here and there can fit
  }
}

/** Gravity: each item, in order of its y, moves to the highest free spot. */
function gravity<T extends Rect & { id: string }>(items: readonly T[], placed: T[] = []): T[] {
  const order = [...items].sort((a, b) => a.y - b.y || a.x - b.x)
  for (const item of order) placed.push({ ...item, y: dropY(item, placed) })
  return placed
}

/**
 * Settles the grid with gravity, so windows float up to fill gaps.
 *
 * `priority` is the window being dragged or resized, and it always wins: it is
 * placed exactly where it was dropped, anything it overlaps is pushed below
 * it, and only then does everything (it included) float up. Because the
 * dragged window never yields, small pointer movements can't make two windows
 * flip back and forth.
 *
 * Returns items in their original order.
 */
export function compact<T extends Rect & { id: string }>(items: readonly T[], priority?: string): T[] {
  const pinned = items.find((i) => i.id === priority)
  let placed: T[]
  if (pinned) {
    const others = gravity(items.filter((i) => i !== pinned), [{ ...pinned, y: Math.max(0, pinned.y) }])
    // Second pass closes the gaps left once the pinned window floats up too.
    placed = gravity(others)
  } else {
    placed = gravity(items)
  }
  const byId = new Map(placed.map((p) => [p.id, p]))
  return items.map((i) => byId.get(i.id)!)
}

/** Keeps a rect inside the grid's columns and at or above its minimum size. */
export function clampRect(r: Rect, cols: number, min: { w: number; h: number }): Rect {
  const w = Math.max(min.w, Math.min(r.w, Math.max(cols, min.w)))
  const h = Math.max(min.h, r.h)
  const x = Math.max(0, Math.min(r.x, Math.max(0, cols - w)))
  const y = Math.max(0, r.y)
  return { x, y, w, h }
}
