// A small pixel-style modal, shared by the PROJECT menu and the input's
// after-take choice. Buttons go in a .dlg-buttons row.

import { type ReactNode, useEffect } from 'react'
import './dialog.css'

/** A small pixel-style modal. Esc or clicking outside cancels. */
export function Dialog({ title, children, onCancel }: { title: string; children: ReactNode; onCancel: () => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onCancel()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onCancel])
  return (
    <div className="dlg-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="dlg panel" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  )
}
