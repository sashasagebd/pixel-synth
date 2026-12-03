import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import '@fontsource/silkscreen/latin-400.css' // default font
import './styles/pixel.css'
import { sampleLibrary } from './samples/library'
import { applyTheme, loadThemeChoice } from './theme/theme'

applyTheme(loadThemeChoice())
void sampleLibrary.load()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Dev only: hot-swapping the audio engine, stores or MIDI leaves the old copies
// running next to the new ones (a second engine answering MIDI, a second
// project store). Reload the whole page for those instead; the project autosaves.
if (import.meta.hot) {
  import.meta.hot.on('vite:beforeUpdate', ({ updates }) => {
    if (updates.some((u) => /\/src\/(audio|state|app|midi|samples|io)\/|\/src\/App\.tsx$/.test(u.path))) location.reload()
  })
}
