/**
 * Snap-grid geometry. Windows sit on a grid of CELL-pixel cells and stay
 * where they are put; only overlaps get pushed out of the way. Pure
 * functions, no DOM.
 */

export const CELL = 8 // px

export type Rect = { x: number; y: number; w: number; h: number }

export function collides(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

export function bottom(rects: readonly Rect[]): number {
  return rects.reduce((m, r) => Math.max(m, r.y + r.h), 0)
}

/** The first y at or below `from` where `item` overlaps nothing in `placed`. */
function dropY(item: Rect, placed: readonly Rect[], from: number): number {
  let y = from
  for (;;) {
    const hits = placed.filter((p) => collides({ ...item, y }, p))
    if (hits.length === 0) return y
    y = bottom(hits) // nothing between here and there can fit
  }
}

/**
 * Removes overlaps by pushing windows down. Nothing moves unless it overlaps.
 *
 * `priority` is the window being dragged or resized, and it always wins: it
 * stays exactly where it was dropped and whatever it overlaps moves below it.
 * Because it never yields, small pointer movements can't make two windows
 * flip back and forth.
 *
 * Returns items in their original order.
 */
export function resolveOverlaps<T extends Rect & { id: string }>(items: readonly T[], priority?: string): T[] {
  const pinned = items.find((i) => i.id === priority)
  const placed: T[] = pinned ? [{ ...pinned, y: Math.max(0, pinned.y) }] : []
  const rest = items.filter((i) => i !== pinned).sort((a, b) => a.y - b.y || a.x - b.x)
  for (const item of rest) placed.push({ ...item, y: dropY(item, placed, Math.max(0, item.y)) })
  const byId = new Map(placed.map((p) => [p.id, p]))
  return items.map((i) => byId.get(i.id)!)
}

/**
 * Floats every item straight up (TIDY UP): each keeps its x and slides up
 * until it meets an item above it or the top. Items are settled top to
 * bottom, so a whole column closes up. Expects no overlaps (the grid never
 * has any). Returns items in their original order.
 */
export function floatUp<T extends Rect & { id: string }>(items: readonly T[]): T[] {
  const placed: T[] = []
  for (const item of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const sideBySide = (p: Rect) => p.x < item.x + item.w && item.x < p.x + p.w
    const y = placed.filter(sideBySide).reduce((m, p) => Math.max(m, p.y + p.h), 0)
    placed.push({ ...item, y: Math.min(item.y, y) })
  }
  const byId = new Map(placed.map((p) => [p.id, p]))
  return items.map((i) => byId.get(i.id)!)
}

/** First free w×h spot, scanning rows top to bottom, then left to right. */
export function findFreeSpot(rects: readonly Rect[], w: number, h: number, cols: number): { x: number; y: number } {
  const maxX = Math.max(0, cols - w)
  const end = bottom(rects)
  for (let y = 0; y < end; y++) {
    for (let x = 0; x <= maxX; x++) {
      if (!rects.some((r) => collides({ x, y, w, h }, r))) return { x, y }
    }
  }
  return { x: 0, y: end }
}

/** Keeps a rect inside the grid's columns and at or above its minimum size. */
export function clampRect(r: Rect, cols: number, min: { w: number; h: number }): Rect {
  const w = Math.max(min.w, Math.min(r.w, Math.max(cols, min.w)))
  const h = Math.max(min.h, r.h)
  const x = Math.max(0, Math.min(r.x, Math.max(0, cols - w)))
  const y = Math.max(0, r.y)
  return { x, y, w, h }
}
