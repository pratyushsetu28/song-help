import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Self-hosted, and only the weight axis: the app sets weights from 400 to 650
// but never stretches the face, so shipping the width axis would be bytes for
// nothing. Self-hosting rather than a Google Fonts <link> keeps the first
// paint off a third-party connection and works offline, which this app needs.
import '@fontsource-variable/bricolage-grotesque/wght.css'
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
