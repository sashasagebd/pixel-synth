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
