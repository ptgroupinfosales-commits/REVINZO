import { useState } from 'react'
import { Link } from 'react-router'
import { Logo, SignOut } from '../components/Shell'
import { Badge, Button, Card, Confirm, ErrorNotice, Load, Notice, PageHead } from '../components/ui'
import { api } from '../lib/api'
import { Mailbox } from '../components/email'
import { SecurityCards } from '../components/security'
import { useAction, useApi } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'
import type { ModuleInfo } from '../lib/types'
import { ModuleList } from './SettingsPages'

interface PlatformData {
  email: 'simulated' | 'sandbox' | 'live' | 'off'
  sendingPaused: boolean
  tenants: { id: string; name: string; status: 'active' | 'suspended'; sendingPaused: boolean; customers: number; members: number }[]
}

/** Administrators can do nothing here before two-step sign-in is on. The server refuses it as well. */
export function PlatformPage() {
  const { t } = useI18n()
  const { me, refresh } = useSession()
  if (me?.user.twoStep) return <PlatformOverview />
  return (
    <div className="public wide">
      <header>
        <Logo />
        <SignOut />
      </header>
      <main className="stack-lg">
        <PageHead title={t('platform.title')} />
        <Notice tone="warn">{t('error.two_step_required')}</Notice>
        <SecurityCards onChange={() => void refresh()} />
      </main>
    </div>
  )
}

function PlatformOverview() {
  const { t } = useI18n()
  const { me } = useSession()
  const data = useApi<PlatformData>('/platform')
  const [open, setOpen] = useState<string | null>(null)
  const [stopping, setStopping] = useState(false)
  const { busy, error, run } = useAction()
  const act = (path: string, body: object) =>
    void run(async () => {
      await api.post(path, body)
      data.reload()
    }).then((ok) => ok && setStopping(false))
  return (
    <div className="public wide">
      <header>
        <Logo />
        <span className="actions">
          {me?.business && <Link to="/">{t('platform.back')}</Link>}
          <SignOut />
        </span>
      </header>
      <main>
        <PageHead title={t('platform.title')} />
        <Load {...data}>
          {(d) => (
            <div className="stack-lg">
              {!stopping && <ErrorNotice error={error} />}
              {d.sendingPaused ? (
                <Notice
                  tone="bad"
                  action={
                    <Button variant="secondary" busy={busy} onClick={() => act('/platform/sending', { paused: false })}>
                      {t('stop.resume')}
                    </Button>
                  }
                >
                  {t('stop.activePlatform')}
                </Notice>
              ) : (
                <div>
                  <Button variant="danger" onClick={() => setStopping(true)}>
                    {t('platform.stopAll')}
                  </Button>
                </div>
              )}
              <Card title={t('platform.email')}>
                <p>{t(`platform.email.${d.email}`)}</p>
                {d.email === 'simulated' && (
                  <details>
                    <summary>{t('mailbox.title')}</summary>
                    <Mailbox path="/platform/mailbox" />
                  </details>
                )}
              </Card>
              <Card title={t('platform.businesses', { n: d.tenants.length })}>
                <p className="hint">{t('platform.hint')}</p>
                <ul className="rows">
                  {d.tenants.map((b) => (
                    <li key={b.id} className="top">
                      <span>
                        <strong>{b.name}</strong>
                        <small>{t('platform.counts', { customers: b.customers, members: b.members })}</small>
                        {open === b.id && <TenantModules id={b.id} />}
                      </span>
                      <span className="actions">
                        <Badge tone={b.status === 'active' ? 'good' : 'bad'}>{t(`tenant.${b.status}`)}</Badge>
                        {b.sendingPaused && <Badge tone="warn">{t('platform.paused')}</Badge>}
                        <Button variant="quiet" aria-expanded={open === b.id} aria-label={`${t('settings.modules')}: ${b.name}`} onClick={() => setOpen(open === b.id ? null : b.id)}>
                          {t('settings.modules')}
                        </Button>
                        <Button
                          variant="quiet"
                          busy={busy}
                          aria-label={`${t(b.status === 'active' ? 'platform.suspend' : 'platform.activate')}: ${b.name}`}
                          onClick={() => act(`/platform/tenants/${b.id}/status`, { status: b.status === 'active' ? 'suspended' : 'active' })}
                        >
                          {t(b.status === 'active' ? 'platform.suspend' : 'platform.activate')}
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
            </div>
          )}
        </Load>
      </main>
      {stopping && (
        <Confirm title={t('platform.stopAll')} body={t('platform.stopBody')} confirm={t('platform.stopAll')} danger busy={busy} error={error} onClose={() => setStopping(false)} onConfirm={() => act('/platform/sending', { paused: true })} />
      )}
    </div>
  )
}

function TenantModules({ id }: { id: string }) {
  const { t } = useI18n()
  const data = useApi<{ modules: ModuleInfo[] }>(`/platform/tenants/${id}/modules`)
  const { busy, error, run } = useAction()
  return (
    <>
      <ErrorNotice error={error} />
      <Load {...data}>
        {(d) => (
          <ModuleList
            modules={d.modules}
            action={(m) =>
              m.status !== 'planned' &&
              !m.core && (
                <Button
                  variant="quiet"
                  busy={busy}
                  aria-label={`${t(m.enabled ? 'common.deactivate' : 'common.activate')}: ${m.name}`}
                  onClick={() =>
                    void run(async () => {
                      await api.post(`/platform/tenants/${id}/modules`, { key: m.key, enabled: !m.enabled })
                      data.reload()
                    })
                  }
                >
                  {t(m.enabled ? 'common.deactivate' : 'common.activate')}
                </Button>
              )
            }
          />
        )}
      </Load>
    </>
  )
}
