import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { ModuleKey } from '../../shared/modules'
import type { Permission } from '../../shared/permissions'
import { api, ApiFailure, setCsrfToken, setSignedOutHandler } from './api'
import { chosenLanguage, useI18n } from './i18n'
import type { Me } from './types'

interface Session {
  /** undefined while loading, null when signed out. */
  me: Me | null | undefined
  failed: boolean
  refresh: () => Promise<void>
}
const Context = createContext<Session | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null | undefined>(undefined)
  const [failed, setFailed] = useState(false)
  const { setLanguage } = useI18n()

  const refresh = useCallback(async () => {
    try {
      const next = await api.get<Me>('/auth/me')
      setCsrfToken(next.csrfToken)
      const chosen = chosenLanguage.take()
      if (chosen && chosen !== next.user.language) {
        // Not worth stopping a sign-in for: without it the account keeps its language.
        await api.post('/auth/language', { language: chosen }).then(
          () => (next.user.language = chosen),
          () => undefined,
        )
      }
      // Before the first page, so it never appears in one language and changes to another.
      await setLanguage(next.user.language)
      setMe(next)
      setFailed(false)
    } catch (e) {
      if (e instanceof ApiFailure && e.status === 401) setMe(null)
      else setFailed(true)
    }
  }, [setLanguage])

  useEffect(() => {
    setSignedOutHandler(() => setMe(null))
    void refresh()
  }, [refresh])

  const value = useMemo(() => ({ me, failed, refresh }), [me, failed, refresh])
  return <Context value={value}>{children}</Context>
}

export function useSession(): Session {
  const value = useContext(Context)
  if (!value) throw new Error('SessionProvider is missing')
  return value
}

/** For pages that only render inside a business. The server checks every permission again. */
export function useBusiness() {
  const { me, refresh } = useSession()
  if (!me?.business) throw new Error('No active business')
  const business = me.business
  return {
    me,
    business,
    refresh,
    can: (p: Permission) => business.permissions.includes(p),
    has: (m: ModuleKey) => business.modules[m],
  }
}
