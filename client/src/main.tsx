import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { SheetTab } from './SheetTab.tsx'

// /?sheet=<id> is a browser tab that shows only that character sheet (opened by the "New tab" button)
const sheetId = new URLSearchParams(location.search).get('sheet')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {sheetId ? <SheetTab id={sheetId} /> : <App />}
  </StrictMode>,
)
