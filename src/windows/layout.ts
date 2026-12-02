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

/**
 * Applies gravity: each item, in order of its y, moves to the highest spot
 * that doesn't overlap items already placed. `priority` wins ties at the same
 * y, which is how a dragged window claims its spot ahead of the others.
 * Returns items in their original order.
 */
export function compact<T extends Rect & { id: string }>(items: readonly T[], priority?: string): T[] {
  const order = [...items].sort((a, b) => {
    if (a.y !== b.y) return a.y - b.y
    if (a.id === priority) return -1
    if (b.id === priority) return 1
    return a.x - b.x
  })

  const placed: T[] = []
  for (const item of order) {
    let y = 0
    for (;;) {
      const hits = placed.filter((p) => collides({ ...item, y }, p))
      if (hits.length === 0) break
      y = bottom(hits) // nothing between here and there can fit
    }
    placed.push({ ...item, y })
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
