/**
 * Automation lanes in the Song window (Milestone 20): one row per lane under
 * its track (or under MASTER). Click to add a point, drag to move it (it
 * snaps to beats; Shift for free), right-click to delete it. The line shows
 * the value along the song; the label shows the setting, and its value while
 * dragging. "+ LANE" adds a lane for another setting.
 */

import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  addLane,
  addPoint,
  type AutoLane,
  type AutoParam,
  laneValue,
  MASTER_PARAMS,
  movePoint,
  paramOf,
  removeLane,
  removePoint,
  SNAP_TICKS,
  trackParams,
} from '../state/automation'
import { BAR_TICKS, BEATS_PER_BAR, PPQ, type Project } from '../state/project'
import { projectStore, useProject } from '../state/projectStore'
import { fromKnob, toKnob } from '../state/sound'

export const LANE_PX = 40
const PAD = 4 // room above and below the line, so points at the ends stay grabbable
const DOT = 8

const yOf = (param: AutoParam, v: number) => PAD + (1 - toKnob(param.spec, v)) * (LANE_PX - 2 * PAD)
const valueAt = (param: AutoParam, y: number) => fromKnob(param.spec, 1 - (y - PAD) / (LANE_PX - 2 * PAD))
const where = (tick: number) => `bar ${Math.floor(tick / BAR_TICKS) + 1}.${Math.floor((tick % BAR_TICKS) / PPQ) + 1}`

/** The settings a row can still get a lane for, grouped as in the picker. */
function choices(p: Project, trackId: string | null): { group: string; params: AutoParam[] }[] {
  const used = new Set(p.song.lanes.filter((l) => l.trackId === trackId).map((l) => l.param))
  const free = (ps: AutoParam[]) => ps.filter((x) => !used.has(x.key))
  if (trackId === null) return [{ group: 'MASTER', params: free(MASTER_PARAMS) }]
  const t = p.tracks.find((x) => x.id === trackId)
  if (!t) return []
  const all = free(trackParams(t.kind)).filter((x) => !x.engine || (t.kind === 'synth' && t.synth.engine === x.engine))
  return [
    {
      group: 'MIX',
      params: all.filter((x) => !x.key.includes('.') || x.key.startsWith('send.')),
    },
    { group: 'EQ', params: all.filter((x) => x.key.startsWith('eq.')) },
    { group: 'SOUND', params: all.filter((x) => x.key.startsWith('synth.')) },
  ].filter((g) => g.params.length > 0)
}

type Props = { trackId: string | null; barPx: number; width: number }

/** A row's lanes, then the "+ LANE" row. */
export function AutoLanes({ trackId, barPx, width }: Props) {
  const lanes = useProject((p) => p.song.lanes)
  const project = useProject((p) => p)
  const mine = lanes.filter((l) => l.trackId === trackId)
  const groups = choices(project, trackId)
  return (
    <>
      {mine.map((l) => (
        <LaneRow key={l.id} lane={l} barPx={barPx} width={width} />
      ))}
      <div className="song-auto song-auto-add">
        <span className="song-label">
          {groups.length > 0 ? (
            <select
              className="px-select"
              value=""
              aria-label="Add an automation lane"
              title="Add an automation lane: pick the setting it moves while SONG plays"
              onChange={(e) => {
                const key = e.target.value
                if (key) projectStore.set((p) => addLane(p, trackId, key).project)
              }}
            >
              <option value="">+ LANE</option>
              {groups.map((g) => (
                <optgroup key={g.group} label={g.group}>
                  {g.params.map((x) => (
                    <option key={x.key} value={x.key}>
                      {x.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          ) : (
            <span className="hint">ALL LANES USED</span>
          )}
        </span>
        <div className="song-auto-area" />
      </div>
    </>
  )
}

function LaneRow({ lane, barPx, width }: { lane: AutoLane; barPx: number; width: number }) {
  const param = useProject((p) => paramOf(p, lane))
  // Engine settings act only while their engine is on.
  const acts = useProject((p) => {
    const t = p.tracks.find((x) => x.id === lane.trackId)
    return !param?.engine || (t?.kind === 'synth' && t.synth.engine === param.engine)
  })
  const drag = useRef<{ index: number } | null>(null)
  const [shown, setShown] = useState<number | null>(null)
  if (!param) return null

  const tickAt = (e: { clientX: number; shiftKey: boolean }, el: Element) => {
    const raw = ((e.clientX - el.getBoundingClientRect().left) / barPx) * BAR_TICKS
    return Math.max(0, e.shiftKey ? Math.round(raw) : Math.round(raw / SNAP_TICKS) * SNAP_TICKS)
  }
  const yAt = (e: { clientY: number }, el: Element) => e.clientY - el.getBoundingClientRect().top

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const area = e.currentTarget
    const dot = (e.target as HTMLElement).closest<HTMLElement>('.song-dot')
    let index = dot ? Number(dot.dataset.i) : -1
    if (index < 0) {
      const value = valueAt(param, yAt(e, area))
      let added = -1
      projectStore.set((p) => {
        const r = addPoint(p, lane.id, { tick: tickAt(e, area), value })
        added = r.index
        return r.project
      })
      index = added
      setShown(value)
    }
    if (index < 0) return
    area.setPointerCapture(e.pointerId)
    drag.current = { index }
  }
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    const area = e.currentTarget
    const value = valueAt(param, yAt(e, area))
    setShown(value)
    projectStore.set((p) => movePoint(p, lane.id, d.index, tickAt(e, area), value))
  }
  const onUp = () => {
    drag.current = null
    setShown(null)
  }

  // The line: flat before the first point and after the last; stepped settings drawn as steps.
  const pts = lane.points
  const xs = (tick: number) => (tick / BAR_TICKS) * barPx
  let line = ''
  if (pts.length > 0) {
    const coords: [number, number][] = [[0, yOf(param, pts[0].value)]]
    if (param.spec.step) {
      const step = BAR_TICKS / BEATS_PER_BAR / 4
      for (let t = pts[0].tick; t <= pts[pts.length - 1].tick; t += step) {
        const y = yOf(param, laneValue(pts, param.spec, t))
        coords.push([xs(t), coords[coords.length - 1][1]], [xs(t), y])
      }
    } else for (const p of pts) coords.push([xs(p.tick), yOf(param, p.value)])
    coords.push([width, yOf(param, pts[pts.length - 1].value)])
    line = coords.map(([x, y]) => `${Math.round(x)},${Math.round(y)}`).join(' ')
  }
  const engineNote = param.engine && !acts ? ` (acts only on the ${param.engine.toUpperCase()} engine)` : ''

  return (
    <div className={`song-auto${acts ? '' : ' off'}`}>
      <span className="song-label" title={`${param.name}${engineNote}`}>
        <span className="song-auto-name">{shown !== null ? param.spec.format(shown) : param.name}</span>
        <button
          className="seq-btn song-auto-del"
          aria-label={`Delete the ${param.name} lane`}
          title={`Delete the ${param.name} lane`}
          onClick={() => projectStore.set((p) => removeLane(p, lane.id))}
        >
          X
        </button>
      </span>
      <div
        className="song-auto-area"
        title={pts.length === 0 ? 'Click to add a point (snaps to beats; Shift for free)' : undefined}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onContextMenu={(e) => {
          e.preventDefault()
          const dot = (e.target as HTMLElement).closest<HTMLElement>('.song-dot')
          if (dot) projectStore.set((p) => removePoint(p, lane.id, Number(dot.dataset.i)))
        }}
      >
        {line && (
          <svg className="song-auto-line" width={width} height={LANE_PX} shapeRendering="crispEdges" aria-hidden>
            <polyline points={line} />
          </svg>
        )}
        {pts.map((p, i) => (
          <span
            key={i}
            className="song-dot"
            data-i={i}
            style={{
              left: Math.round(xs(p.tick) - DOT / 2),
              top: Math.round(yOf(param, p.value) - DOT / 2),
            }}
            title={`${param.spec.format(p.value)} at ${where(p.tick)} (drag to move, right-click to delete)`}
          />
        ))}
      </div>
    </div>
  )
}
