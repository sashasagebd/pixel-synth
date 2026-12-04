/** Menus opened rarely (a right-click), loaded on demand to keep the first load small. */

import { lazy, Suspense, type ComponentProps } from 'react'

const Menu = lazy(() => import('./MidiLearnMenu').then((m) => ({ default: m.MidiLearnMenu })))

export function MidiLearnMenu(props: ComponentProps<typeof Menu>) {
  return (
    <Suspense fallback={null}>
      <Menu {...props} />
    </Suspense>
  )
}
