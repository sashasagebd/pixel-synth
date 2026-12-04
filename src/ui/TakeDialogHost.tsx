/**
 * Shows the after-take dialog (KEEP / PUT ON KIT / DISCARD) when a recording
 * of the live input finishes. The dialog (with the input's take controls)
 * loads only then, to keep the first load small.
 */

import { lazy, Suspense } from 'react'
import { useApp } from '../app/context'
import { useTake } from '../app/useTake'

const TakeDialog = lazy(() => import('./TakeControls').then((m) => ({ default: m.TakeDialog })))

export function TakeDialogHost() {
  const { takes } = useApp()
  const state = useTake(takes)
  if (state.phase !== 'done' || !takes) return null
  return (
    <Suspense fallback={null}>
      <TakeDialog take={state.take} onClose={() => takes.clear()} />
    </Suspense>
  )
}
