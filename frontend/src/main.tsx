import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import App from './App.tsx'
import { queryClient } from './lib/queryClient'
import { initLanguage } from './lib/i18n'
import { applyThemeFor } from './lib/theme'

// Every page is dark (Lime Night) except the bill, printed reports and the payment page: set it before anything
// paints, so a page never flashes the wrong look while loading.
applyThemeFor(window.location.pathname)

// A saved Tamil, Malayalam or Hindi choice loads its words first, so the screens never flash English.
// English (the default) has nothing to load and renders straight away.
void initLanguage().finally(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </QueryClientProvider>
    </StrictMode>,
  )
})
