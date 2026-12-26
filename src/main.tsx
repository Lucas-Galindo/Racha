import '@fontsource-variable/anybody/wdth.css'
import '@fontsource-variable/schibsted-grotesk/wght.css'
import './styles.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Router } from 'wouter'
import { App } from './App'
import { BASE } from './lib/base'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Router base={BASE}>
      <App />
    </Router>
  </StrictMode>,
)
