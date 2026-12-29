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
