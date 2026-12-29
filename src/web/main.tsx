import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/be-vietnam-pro/400.css'
import '@fontsource/be-vietnam-pro/500.css'
import '@fontsource/be-vietnam-pro/600.css'
import { App } from './App'
import { loadDictionary } from '../shared/i18n/load'
import { I18nProvider, initialLanguage } from './lib/i18n'
import { SessionProvider } from './lib/session'
import './styles.css'

// Right after a new version goes live, a file of the old or new version can be missing for a moment. Loading the page
// again gets a matching set. At most once a minute, so a real fault does not end in a loop.
window.addEventListener('vite:preloadError', (e) => {
  const last = Number(sessionStorage.getItem('revinzo.reloaded') ?? 0)
  if (Date.now() - last < 60_000) return
  sessionStorage.setItem('revinzo.reloaded', String(Date.now()))
  e.preventDefault()
  location.reload()
})

const language = initialLanguage()
document.documentElement.lang = language
const dict = await loadDictionary(language)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider initial={{ language, dict }}>
      <SessionProvider>
        <App />
      </SessionProvider>
    </I18nProvider>
  </StrictMode>,
)
