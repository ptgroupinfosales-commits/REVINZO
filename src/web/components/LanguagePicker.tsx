import { LANGUAGES, type Language } from '../../shared/constants'
import { api } from '../lib/api'
import { LANGUAGE_NAMES, useI18n } from '../lib/i18n'

export const LanguagePicker = ({ value, onChange, languages = LANGUAGES }: { value: Language; onChange: (l: Language) => void; languages?: readonly Language[] }) => {
  const { t } = useI18n()
  return (
    <select className="language" aria-label={t('common.language')} value={value} onChange={(e) => onChange(e.target.value as Language)}>
      {languages.map((l) => (
        <option key={l} value={l}>
          {LANGUAGE_NAMES[l]}
        </option>
      ))}
    </select>
  )
}

/** For someone who is signed in: changes the screen at once and keeps the choice with the account. */
export function AccountLanguage() {
  const { language, setLanguage } = useI18n()
  return (
    <LanguagePicker
      value={language}
      onChange={(l) => {
        void setLanguage(l)
        // If this fails, the browser still remembers it. Settings show the error.
        void api.post('/auth/language', { language: l }).catch(() => undefined)
      }}
    />
  )
}
