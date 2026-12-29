import { useState } from 'react'
import { Link } from 'react-router'
import { isBuilt } from '../../shared/modules'
import { PLAN_KEYS, type PlanKey } from '../../shared/plans'
import { Logo, SignOut } from '../components/Shell'
import { Badge, Button, Card, Check, Confirm, ErrorNotice, Load, Notice, PageHead, SelectField, TextField } from '../components/ui'
import { api } from '../lib/api'
import { Mailbox } from '../components/email'
import { SecurityCards } from '../components/security'
import { useAction, useApi, useDebounced } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'
import type { ModuleInfo } from '../lib/types'
import { lastDay } from './PlanPage'
import { ModuleList } from './SettingsPages'

interface PlatformData {
  email: 'simulated' | 'sandbox' | 'live' | 'off'
  sendingPaused: boolean
  total: number
  requests: number
  page: number
  pages: number
  tenants: PlatformTenant[]
}
interface PlatformTenant {
  id: string
  name: string
  status: 'active' | 'suspended'
  sendingPaused: boolean
  customers: number
  members: number
  messages: number
  plan: PlanKey
  /** Null while nobody has chosen one. */
  chosenPlan: PlanKey | null
  validUntil: string | null
  requestedPlan: PlanKey | null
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
  const { t, number, date } = useI18n()
  const { me } = useSession()
  const [search, setSearch] = useState('')
  const [requests, setRequests] = useState(false)
  const [page, setPage] = useState(1)
  const q = useDebounced(search, 300)
  const data = useApi<PlatformData>(`/platform?${new URLSearchParams({ q, page: String(page), ...(requests ? { requests: '1' } : {}) }).toString()}`)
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
              <Card title={t('platform.businesses', { n: d.total })}>
                <p className="hint">{t('platform.hint')}</p>
                <div className="filters">
                  <TextField
                    label={t('platform.search')}
                    type="search"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value)
                      setPage(1)
                    }}
                  />
                </div>
                {(requests || d.requests > 0) && (
                  <Check
                    label={t('platform.onlyRequests', { n: d.requests })}
                    checked={requests}
                    onChange={(e) => {
                      setRequests(e.target.checked)
                      setPage(1)
                    }}
                  />
                )}
                {d.tenants.length === 0 && <p>{t('platform.noneFound')}</p>}
                <ul className="rows">
                  {d.tenants.map((b) => (
                    <li key={b.id} className="top">
                      <span>
                        <strong>{b.name}</strong>
                        <small>{t('platform.counts', { customers: number(b.customers), members: number(b.members), messages: number(b.messages) })}</small>
                        <small>
                          {t('plan.current', { plan: t(`plan.${b.plan}`) })}
                          {b.validUntil && ` · ${t(b.plan === b.chosenPlan ? 'plan.until' : 'plan.endedOn', { date: date(lastDay(b.validUntil), 'UTC') })}`}
                        </small>
                        {b.requestedPlan && <Badge tone="warn">{t('platform.wants', { plan: t(`plan.${b.requestedPlan}`) })}</Badge>}
                      </span>
                      <span className="actions">
                        <Badge tone={b.status === 'active' ? 'good' : 'bad'}>{t(`tenant.${b.status}`)}</Badge>
                        {b.sendingPaused && <Badge tone="warn">{t('platform.paused')}</Badge>}
                        <Button variant="quiet" aria-expanded={open === b.id} aria-label={`${t('platform.manage')}: ${b.name}`} onClick={() => setOpen(open === b.id ? null : b.id)}>
                          {t('platform.manage')}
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
                      {open === b.id && (
                        <div className="row-form stack">
                          <TenantPlan key={`${b.plan}${b.validUntil}${b.requestedPlan}`} b={b} onChange={data.reload} />
                          <TenantModules key={b.plan} id={b.id} />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
                {d.pages > 1 && (
                  <div className="pager">
                    <Button variant="secondary" disabled={d.page <= 1} onClick={() => setPage(d.page - 1)}>
                      {t('common.previous')}
                    </Button>
                    <span>{t('common.page', { page: d.page, pages: d.pages })}</span>
                    <Button variant="secondary" disabled={d.page >= d.pages} onClick={() => setPage(d.page + 1)}>
                      {t('common.next')}
                    </Button>
                  </div>
                )}
              </Card>
              <PlatformAudit />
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

function TenantPlan({ b, onChange }: { b: PlatformTenant; onChange: () => void }) {
  const { t } = useI18n()
  const [plan, setPlan] = useState<PlanKey>(b.requestedPlan ?? b.chosenPlan ?? b.plan)
  const [until, setUntil] = useState(b.validUntil && b.plan === b.chosenPlan ? lastDay(b.validUntil).slice(0, 10) : '')
  const { busy, error, run } = useAction()
  const send = (path: string, body: object) =>
    void run(async () => {
      await api.post(`/platform/tenants/${b.id}/${path}`, body)
      onChange()
    })
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        send('plan', { plan, validUntil: until || null })
      }}
    >
      <div className="cols">
        <SelectField label={t('settings.plan')} value={plan} onChange={(e) => setPlan(e.target.value as PlanKey)}>
          {PLAN_KEYS.map((p) => (
            <option key={p} value={p}>
              {t(`plan.${p}`)}
            </option>
          ))}
        </SelectField>
        <TextField label={t('platform.lastDay')} hint={t('platform.lastDayHint')} type="date" value={until} error={error?.fields.validUntil} onChange={(e) => setUntil(e.target.value)} />
      </div>
      <p className="hint">{t('platform.planHint')}</p>
      <ErrorNotice error={error} />
      <div className="actions">
        <Button type="submit" busy={busy}>
          {t('platform.setPlan')}
        </Button>
        {b.requestedPlan && (
          <Button variant="quiet" busy={busy} onClick={() => send('plan/decline', {})}>
            {t('platform.decline')}
          </Button>
        )}
      </div>
    </form>
  )
}

function PlatformAudit() {
  const { t, tx, dateTime } = useI18n()
  const [open, setOpen] = useState(false)
  const data = useApi<{ entries: { id: string; action: string; actorName: string | null; businessName: string | null; createdAt: string; metadata: { plan?: PlanKey } }[] }>(open ? '/platform/audit' : null)
  return (
    <Card title={t('platform.audit')}>
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>{t('platform.auditOpen')}</summary>
        <Load {...data}>
          {(d) => (
            <ul className="rows">
              {d.entries.map((e) => (
                <li key={e.id}>
                  <span>
                    {tx(`audit.${e.action}`, e.action)}
                    {e.metadata.plan && ` (${t(`plan.${e.metadata.plan}`)})`}
                    <small>{[e.businessName, e.actorName].filter(Boolean).join(' · ')}</small>
                  </span>
                  <small>{dateTime(e.createdAt)}</small>
                </li>
              ))}
            </ul>
          )}
        </Load>
      </details>
    </Card>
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
              isBuilt(m.key) &&
              m.inPlan &&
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
