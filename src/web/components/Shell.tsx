import { useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router'
import type { ReactNode } from 'react'
import type { MessageKey } from '../../shared/i18n'
import { api } from '../lib/api'
import { useAction } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { useBusiness, useSession } from '../lib/session'
import { VerifyNotice } from './email'
import { AccountLanguage } from './LanguagePicker'
import { Button, Confirm, Notice } from './ui'

const icon = (d: string) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
)
const ICONS = {
  overview: icon('M4 13h6V4H4zM14 20h6v-9h-6zM4 20h6v-3H4zM14 7h6V4h-6z'),
  customers: icon('M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2.5 21a6.5 6.5 0 0 1 13 0M16 3.5a4 4 0 0 1 0 7.5M18 14.8a6.5 6.5 0 0 1 3.5 6.2'),
  growth: icon('M4 17l5-5 4 4 7-8M15 8h5v5'),
  campaigns: icon('M4 10v4h3l8 5V5l-8 5zM18.5 9.5a4 4 0 0 1 0 5'),
  qr: icon('M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM18 14h2M14 18v2'),
  settings: icon('M4 7h10M18 7h2M4 17h2M10 17h10M16 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z'),
}

export const Logo = () => (
  <span className="logo">
    <img src="/favicon.svg" alt="" width="30" height="30" />
    REVINZO
  </span>
)

export function Shell() {
  const { t } = useI18n()
  const { me, business, can, has, refresh } = useBusiness()
  const { pathname } = useLocation()
  const [stopping, setStopping] = useState(false)
  const action = useAction()
  const nav: [string, MessageKey, ReactNode, boolean][] = [
    ['/', 'nav.overview', ICONS.overview, true],
    ['/customers', 'nav.customers', ICONS.customers, true],
    ['/growth', 'nav.growth', ICONS.growth, can('growth.read') && has('growth')],
    ['/campaigns', 'nav.campaigns', ICONS.campaigns, can('campaigns.read') && has('growth')],
    ['/qr', 'nav.qr', ICONS.qr, has('qr')],
    ['/settings', 'nav.settings', ICONS.settings, true],
  ]
  return (
    <div className="shell">
      <a className="skip" href="#main">
        {t('nav.skip')}
      </a>
      <aside className="side">
        <Logo />
        <nav aria-label={t('nav.main')}>
          {nav
            .filter((n) => n[3])
            .map(([to, label, svg]) => (
              <NavLink key={to} to={to} end={to === '/'} className={to === '/settings' ? 'wide-only' : undefined}>
                {svg}
                <span>{t(label)}</span>
              </NavLink>
            ))}
        </nav>
        <div className="side-foot">
          <strong>{business.name}</strong>
          {me.businesses.length > 1 && <Link to="/businesses">{t('businesses.title')}</Link>}
          <span>{me.user.name}</span>
          <AccountLanguage />
          <SignOut />
          <small>by PT-GROUP</small>
        </div>
      </aside>
      {/* On a phone the bottom bar holds the daily work; language and settings are up here. */}
      <header className="phone-bar">
        <img src="/favicon.svg" alt="" width="28" height="28" />
        {me.businesses.length > 1 ? (
          <Link to="/businesses" className="clip business-link" aria-label={`${business.name}, ${t('businesses.title')}`}>
            {business.name}
          </Link>
        ) : (
          <strong className="clip">{business.name}</strong>
        )}
        <AccountLanguage />
        <Link to="/settings" className="icon-link" aria-label={t('nav.settings')}>
          {ICONS.settings}
        </Link>
      </header>
      <main id="main" tabIndex={-1}>
        <div className="topbar">
          <span className="sim" title={t('shell.simulatedHint')}>
            {t('shell.simulated')}
          </span>
          {can('sending.pause') && !business.sendingPaused && (
            <Button variant="quiet" onClick={() => setStopping(true)}>
              {t('stop.button')}
            </Button>
          )}
        </div>
        {business.sendingPaused && (
          <Notice
            tone="bad"
            action={
              business.sendingPausedByBusiness &&
              can('sending.resume') && (
                <Button
                  variant="secondary"
                  busy={action.busy}
                  onClick={() => void action.run(async () => {
                    await api.post('/business/sending/resume')
                    await refresh()
                  })}
                >
                  {t('stop.resume')}
                </Button>
              )
            }
          >
            {t(business.sendingPausedByBusiness ? 'stop.active' : 'stop.activePlatform')}
          </Notice>
        )}
        <VerifyNotice />
        <div key={pathname} className="page">
          <Outlet />
        </div>
      </main>
      {stopping && (
        <Confirm
          title={t('stop.title')}
          body={t('stop.body')}
          confirm={t('stop.confirm')}
          danger
          busy={action.busy}
          error={action.error}
          onClose={() => setStopping(false)}
          onConfirm={() =>
            void action
              .run(async () => {
                await api.post('/business/sending/stop')
                await refresh()
              })
              .then((ok) => ok && setStopping(false))
          }
        />
      )}
    </div>
  )
}

export function SignOut() {
  const { t } = useI18n()
  const { refresh } = useSession()
  return (
    <button type="button" className="link" onClick={() => void api.post('/auth/logout').finally(() => void refresh())}>
      {t('auth.signOut')}
    </button>
  )
}
