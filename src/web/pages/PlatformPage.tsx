import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { isBuilt, MODULES, type ModuleKey } from '../../shared/modules'
import { ENDING_DAYS, LIMIT_KEYS, PLAN_KEYS, type Period, type PlanKey, type PlanLimits } from '../../shared/plans'
import { addPeriod, lastDay, toCents, toEuro, usePrice } from '../components/plans'
import { Logo, SignOut } from '../components/Shell'
import { Badge, Button, Card, Check, Confirm, ErrorNotice, Load, Notice, PageHead, SelectField, Tabs, TextField } from '../components/ui'
import { api } from '../lib/api'
import { Mailbox, VerifyNotice } from '../components/email'
import { SecurityCards } from '../components/security'
import { useAction, useApi, useDebounced } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'
import type { ModuleInfo } from '../lib/types'
import { PlatformEmail } from './PlatformEmail'
import { PlatformPlans } from './PlatformPlans'
import { PlatformResellers } from './PlatformResellers'
import { ModuleList } from './SettingsPages'

interface PlatformData {
  email: 'simulated' | 'sandbox' | 'live' | 'off'
  sendingPaused: boolean
  total: number
  requests: number
  ending: number
  /** Agreed prices added up. Nothing is charged. */
  money: { paying: number; perMonth: number }
  limits: (PlanLimits & { plan: PlanKey })[]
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
  requestedPeriod: Period | null
  price: number | null
  period: Period | null
  trial: boolean
  reseller: string | null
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
  const { section = 'businesses' } = useParams()
  return (
    <div className="public wide">
      <header>
        <Logo />
        <span className="actions">
          {me?.business ? <Link to="/">{t('platform.back')}</Link> : <Link to="/account">{t('settings.account')}</Link>}
          <SignOut />
        </span>
      </header>
      <main>
        <PageHead title={t('platform.title')} />
        <VerifyNotice />
        <Tabs
          current={section}
          items={[
            { key: 'businesses', to: '/platform', label: t('platform.tab.businesses') },
            { key: 'plans', to: '/platform/plans', label: t('platform.tab.plans') },
            { key: 'resellers', to: '/platform/resellers', label: t('resellers.title') },
            { key: 'email', to: '/platform/email', label: t('platform.tab.email') },
          ]}
        />
        {section === 'plans' ? <PlatformPlans /> : section === 'resellers' ? <PlatformResellers /> : section === 'email' ? <PlatformEmail /> : <PlatformBusinesses />}
      </main>
    </div>
  )
}

function PlatformBusinesses() {
  const { t, number, date, money } = useI18n()
  const price = usePrice()
  const [ending, setEnding] = useState(false)
  const [search, setSearch] = useState('')
  const [requests, setRequests] = useState(false)
  const [page, setPage] = useState(1)
  const q = useDebounced(search, 300)
  const data = useApi<PlatformData>(`/platform?${new URLSearchParams({ q, page: String(page), ...(requests ? { requests: '1' } : {}), ...(ending ? { ending: '1' } : {}) }).toString()}`)
  const [open, setOpen] = useState<string | null>(null)
  const [stopping, setStopping] = useState(false)
  const [suspending, setSuspending] = useState<PlatformTenant | null>(null)
  const { busy, error, run } = useAction()
  const act = (path: string, body: object) =>
    void run(async () => {
      await api.post(path, body)
      data.reload()
    }).then((ok) => {
      if (!ok) return
      setStopping(false)
      setSuspending(null)
    })
  return (
    <>
        <Load {...data}>
          {(d) => (
            <div className="stack-lg">
              {!stopping && !suspending && <ErrorNotice error={error} />}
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
              {d.money.paying > 0 && (
                <div className="stats">
                  <div className="stat">
                    <span>{t('platform.money')}</span>
                    <strong>{money(d.money.perMonth)}</strong>
                    <small>{t('platform.moneyHint', { n: d.money.paying })}</small>
                  </div>
                </div>
              )}
              <Card
                title={t('platform.businesses', { n: d.total })}
                action={
                  <a className="btn btn-secondary" href="/api/platform/export.csv" download>
                    {t('platform.export')}
                  </a>
                }
              >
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
                {(ending || d.ending > 0) && (
                  <Check
                    label={t('platform.onlyEnding', { n: d.ending, days: ENDING_DAYS })}
                    checked={ending}
                    onChange={(e) => {
                      setEnding(e.target.checked)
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
                          {b.plan === b.chosenPlan && (b.trial ? ` · ${t('plan.trial')}` : b.plan !== 'pilot' && b.price !== null && ` · ${price(b.price, b.period ?? 'month')}`)}
                          {b.validUntil && ` · ${t(b.plan === b.chosenPlan ? 'plan.until' : 'plan.endedOn', { date: date(lastDay(b.validUntil), 'UTC') })}`}
                        </small>
                        {b.reseller && <small>{t('platform.via', { name: b.reseller })}</small>}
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
                          onClick={() => (b.status === 'active' ? setSuspending(b) : act(`/platform/tenants/${b.id}/status`, { status: 'active' }))}
                        >
                          {t(b.status === 'active' ? 'platform.suspend' : 'platform.activate')}
                        </Button>
                      </span>
                      {open === b.id && (
                        <div className="row-form stack">
                          <TenantPlan key={`${b.plan}${b.validUntil}${b.requestedPlan}${b.price}`} b={b} limits={d.limits} onChange={data.reload} />
                          <PlanHistory id={b.id} />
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
      {stopping && (
        <Confirm title={t('platform.stopAll')} body={t('platform.stopBody')} confirm={t('platform.stopAll')} danger busy={busy} error={error} onClose={() => setStopping(false)} onConfirm={() => act('/platform/sending', { paused: true })} />
      )}
      {suspending && (
        <Confirm title={`${t('platform.suspend')}: ${suspending.name}`} body={t('platform.suspendBody')} confirm={t('platform.suspend')} danger busy={busy} error={error} onClose={() => setSuspending(null)} onConfirm={() => act(`/platform/tenants/${suspending.id}/status`, { status: 'suspended' })} />
      )}
    </>
  )
}

function TenantPlan({ b, limits, onChange }: { b: PlatformTenant; limits: PlatformData['limits']; onChange: () => void }) {
  const { t, number } = useI18n()
  const [plan, setPlan] = useState<PlanKey>(b.requestedPlan ?? b.chosenPlan ?? b.plan)
  // The end of a trial is not the end of the plan somebody asks for.
  const [until, setUntil] = useState(b.validUntil && b.plan === b.chosenPlan && !(b.trial && b.requestedPlan) ? lastDay(b.validUntil).slice(0, 10) : '')
  // A request brings its own period and the price of the list.
  const [period, setPeriod] = useState<Period>((b.requestedPlan ? b.requestedPeriod : b.period) ?? 'month')
  const [price, setPrice] = useState(b.requestedPlan || b.trial ? '' : toEuro(b.price))
  const [trial, setTrial] = useState(b.trial && !b.requestedPlan)
  const { busy, error, run } = useAction()
  const paid = plan !== 'pilot' && plan !== 'free'
  const limit = limits.find((l) => l.plan === plan)
  const over = LIMIT_KEYS.filter((k) => limit && limit[k] !== null && { customers: b.customers, members: b.members, messagesPerMonth: b.messages }[k] > limit[k])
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
        send('plan', { plan, validUntil: until || null, period: paid ? period : 'month', price: paid && !trial ? toCents(price) : null, trial: paid && trial })
      }}
    >
      <div className="cols">
        <SelectField label={t('settings.plan')} value={plan} onChange={(e) => {
            setPlan(e.target.value as PlanKey)
            // The price in the field was agreed for the other plan.
            setPrice('')
          }}>
          {PLAN_KEYS.map((p) => (
            <option key={p} value={p}>
              {t(`plan.${p}`)}
            </option>
          ))}
        </SelectField>
        <TextField label={t('platform.lastDay')} hint={t('platform.lastDayHint')} type="date" value={until} required={paid && trial} error={error?.fields.validUntil} onChange={(e) => setUntil(e.target.value)} />
      </div>
      {paid && (
        <>
          <Check label={t('platform.trial')} hint={t('platform.trialHint')} checked={trial} onChange={(e) => setTrial(e.target.checked)} />
          {!trial && (
            <div className="cols">
              <SelectField label={t('plan.period')} value={period} onChange={(e) => {
                setPeriod(e.target.value as Period)
                setPrice('')
              }}>
                <option value="month">{t('plan.period.month')}</option>
                <option value="year">{t('plan.period.year')}</option>
              </SelectField>
              <TextField label={t(period === 'year' ? 'catalog.priceYear' : 'catalog.priceMonth')} hint={t('platform.priceHint')} type="number" min={0} max={1000000} step="0.01" value={price} error={error?.fields.price} onChange={(e) => setPrice(e.target.value)} />
            </div>
          )}
        </>
      )}
      {paid && !trial && (
        <div className="actions">
          <Button variant="secondary" onClick={() => setUntil(addPeriod(until, period))}>
            {t(period === 'year' ? 'platform.extendYear' : 'platform.extendMonth')}
          </Button>
        </div>
      )}
      {over.length > 0 && <Notice tone="warn">{t('platform.over', { what: over.map((k) => `${t(`plan.limit.${k}`)} (${number(limit![k]!)})`).join(', ') })}</Notice>}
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

interface AuditDetails {
  plan?: PlanKey | null
  price?: number | null
  period?: Period
  trial?: boolean
  validUntil?: string | null
  module?: string
  enabled?: boolean
  before?: Record<string, number | boolean | null>
  after?: Record<string, number | boolean | null>
}

function PlanHistory({ id }: { id: string }) {
  const { t, tx, date, dateTime } = useI18n()
  const price = usePrice()
  const [open, setOpen] = useState(false)
  const data = useApi<{ entries: { id: string; action: string; createdAt: string; metadata: AuditDetails }[] }>(open ? `/platform/tenants/${id}/plan/history` : null)
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{t('platform.history')}</summary>
      {open && (
        <Load {...data}>
          {({ entries }) =>
            entries.length === 0 ? (
              <p>{t('platform.historyNone')}</p>
            ) : (
              <ul className="rows">
                {entries.map(({ metadata: m, ...e }) => (
                  <li key={e.id}>
                    <span>
                      {tx(`audit.${e.action}`, e.action)}
                      <small>
                        {[
                          m.plan && t(`plan.${m.plan}`),
                          m.trial ? t('plan.trial') : m.price ? price(m.price, m.period ?? 'month') : null,
                          m.validUntil && t('plan.until', { date: date(m.validUntil, 'UTC') }),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                    </span>
                    <small>{dateTime(e.createdAt)}</small>
                  </li>
                ))}
              </ul>
            )
          }
        </Load>
      )}
    </details>
  )
}

/** Old and new value of everything an administrator changed in the list of plans. */
function useCatalogChanges() {
  const { t, money, number } = useI18n()
  return ({ before, after }: AuditDetails) => {
    if (!before || !after) return ''
    const names: Record<string, string> = {
      priceMonth: t('catalog.priceMonth'),
      priceYear: t('catalog.priceYear'),
      customers: t('plan.limit.customers'),
      members: t('plan.limit.members'),
      messagesPerMonth: t('catalog.messages'),
      modules: t('catalog.modules'),
      offered: t('catalog.offered'),
    }
    const show = (k: string, v: number | boolean | null | undefined) => (typeof v === 'boolean' ? t(v ? 'common.yes' : 'common.no') : v === null || v === undefined ? '–' : k.startsWith('price') ? money(v) : number(v))
    return Object.keys(names)
      .filter((k) => before[k] !== after[k])
      .map((k) => `${names[k]!}: ${show(k, before[k])} → ${show(k, after[k])}`)
      .join(', ')
  }
}

function PlatformAudit() {
  const changes = useCatalogChanges()
  const { t, tx, dateTime } = useI18n()
  const [open, setOpen] = useState(false)
  const data = useApi<{ entries: { id: string; action: string; actorName: string | null; businessName: string | null; resellerName: string | null; createdAt: string; metadata: AuditDetails }[] }>(open ? '/platform/audit' : null)
  return (
    <Card title={t('platform.audit')}>
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>{t('platform.auditOpen')}</summary>
        {open && <Load {...data}>
          {(d) => (
            <ul className="rows">
              {d.entries.map((e) => (
                <li key={e.id}>
                  <span>
                    {tx(`audit.${e.action}`, e.action)}
                    {e.metadata.plan && ` (${t(`plan.${e.metadata.plan}`)})`}
                    {e.metadata.module && Object.hasOwn(MODULES, e.metadata.module) && ` (${MODULES[e.metadata.module as ModuleKey].name}: ${t(e.metadata.enabled ? 'tenant.active' : 'modules.off')})`}
                    {e.metadata.after && <small>{changes(e.metadata)}</small>}
                    <small>{[e.businessName, e.resellerName, e.actorName].filter(Boolean).join(' · ')}</small>
                  </span>
                  <small>{dateTime(e.createdAt)}</small>
                </li>
              ))}
            </ul>
          )}
        </Load>}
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
