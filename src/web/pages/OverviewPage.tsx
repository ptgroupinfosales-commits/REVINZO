import { useState } from 'react'
import { Link, Navigate } from 'react-router'
import { WeeklyVisits } from '../components/WeeklyVisits'
import { GettingStarted } from '../components/GettingStarted'
import { Button, ButtonLink, Card, ErrorNotice, Load, Notice, PageHead, TextField } from '../components/ui'
import { CountedAt, FreshnessNotice, ServiceRow } from '../components/shared'
import type { PlanData } from './PlanPage'
import type { TenantSettings } from '../../shared/settings'
import { ENDING_DAYS, LIMIT_KEYS } from '../../shared/plans'
import { lastDay } from '../components/plans'
import { api } from '../lib/api'
import { useAction, useApi } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { useBusiness } from '../lib/session'
import type { Catalog, Overview } from '../lib/types'

export function OverviewPage() {
  const { business, can, has } = useBusiness()
  if (!business.onboarded && can('settings.write')) return <Navigate to="/onboarding" replace />
  return can('growth.read') && has('growth') ? <GrowthOverview /> : <StaffOverview />
}

/** Staff see what helps at the desk, not business figures. */
function StaffOverview() {
  const { t } = useI18n()
  return (
    <>
      <PageHead title={t('nav.overview')} />
      <Card title={t('overview.quick')}>
        <div className="actions">
          <ButtonLink to="/customers">{t('customers.find')}</ButtonLink>
          <ButtonLink to="/customers/new" variant="secondary">
            {t('customers.add')}
          </ButtonLink>
          <ButtonLink to="/customers/requests" variant="secondary">
            {t('requests.title')}
          </ButtonLink>
          <ButtonLink to="/qr" variant="secondary">
            {t('qr.checkins')}
          </ButtonLink>
        </div>
      </Card>
    </>
  )
}

function Stat({ label, value, previous }: { label: string; value: number; previous: number }) {
  const { t, number } = useI18n()
  const change = value - previous
  return (
    <div className="stat">
      <span>{label}</span>
      <strong>{number(value)}</strong>
      <small>
        {/* The text says it in words, so the arrow and its colour are only an extra. */}
        {change !== 0 && (
          <span className={change > 0 ? 'change up' : 'change'} aria-hidden="true">
            {change > 0 ? '▲' : '▼'} {number(Math.abs(change))}
          </span>
        )}
        {t('overview.previous', { n: number(previous) })}
      </small>
    </div>
  )
}

/** Every customer is in exactly one row, so the bars together are the whole list. */
function StatusBars({ o }: { o: Overview }) {
  const { t, number } = useI18n()
  const rows = [
    { status: 'booked', n: o.booked, to: '/customers?status=booked', note: t('overview.bookedNote') },
    { status: 'active', n: o.active, to: '/customers?status=active', note: t('overview.activeNote') },
    { status: 'due', n: o.due, to: '/growth', note: t('overview.dueNote') },
    { status: 'inactive', n: o.inactive, to: '/growth?show=inactive', note: t('overview.inactiveNote') },
    { status: 'unresolved', n: o.unresolved, to: '/customers?status=unresolved', note: t('overview.unresolvedNote') },
    { status: 'no_visits', n: o.noVisits, to: '/customers?status=no_visits', note: '' },
  ] as const
  return (
    <ul className="status-bars">
      {rows
        .filter((r) => r.n > 0 || (r.status !== 'unresolved' && r.status !== 'no_visits'))
        .map((r) => (
          <li key={r.status}>
            <Link to={r.to}>
              <span>{t(`status.${r.status}`)}</span>
              <strong>{number(r.n)}</strong>
              <span className="track" aria-hidden="true">
                <span className={r.status === 'due' || r.status === 'inactive' ? 'attention' : undefined} style={{ width: `${(r.n / o.totalCustomers) * 100}%` }} />
              </span>
              {r.note && <small>{r.note}</small>}
            </Link>
          </li>
        ))}
    </ul>
  )
}

function GrowthOverview() {
  const { t } = useI18n()
  const { business, can } = useBusiness()
  const overview = useApi<Overview>('/growth/overview')
  return (
    <>
      <PageHead title={t('nav.overview')}>
        {/* Without customers the card below says how to start. */}
        {overview.data && overview.data.totalCustomers > 0 && (
          <>
            <ButtonLink to="/customers/new" variant="secondary">
              {t('customers.add')}
            </ButtonLink>
            {can('campaigns.write') && <ButtonLink to="/campaigns/new">{t('campaign.new')}</ButtonLink>}
          </>
        )}
      </PageHead>
      <Load {...overview}>
        {(o) => {
          const actions = [
            o.todo.bookingRequests > 0 && { key: 'requests', text: t('todo.requests', { n: o.todo.bookingRequests }), to: '/customers/requests', cta: t('todo.view') },
            o.due > 0 && { key: 'due', text: t('todo.due', { n: o.due }), to: '/growth', cta: t('todo.view') },
            o.inactive > 0 && { key: 'inactive', text: t('todo.inactive', { n: o.inactive }), to: '/growth?show=inactive', cta: t('todo.view') },
            o.todo.pendingCheckins > 0 && { key: 'checkins', text: t('todo.checkins', { n: o.todo.pendingCheckins }), to: '/qr', cta: t('todo.confirm') },
            o.todo.unresolvedBookings > 0 && { key: 'unresolved', text: t('todo.unresolved', { n: o.todo.unresolvedBookings }), to: '/customers?status=unresolved', cta: t('todo.update') },
            o.todo.openComplaints > 0 && { key: 'feedback', text: t('todo.feedback', { n: o.todo.openComplaints }), to: '/growth/feedback', cta: t('todo.view') },
          ].filter((a) => a !== false)
          return (
            <div className="overview">
              <FreshnessNotice freshness={o.freshness} />
              <PlanNotice />
              <GettingStarted o={o} />
              <Card title={t('overview.actions')}>
                {o.totalCustomers === 0 ? (
                  <div className="stack">
                    <p>{t('overview.empty')}</p>
                    <div className="actions">
                      <ButtonLink to="/customers/import">{t('customers.import')}</ButtonLink>
                      <ButtonLink to="/customers/new" variant="secondary">
                        {t('customers.add')}
                      </ButtonLink>
                    </div>
                  </div>
                ) : actions.length === 0 ? (
                  <p>{t('overview.nothing')}</p>
                ) : (
                  <ul className="rows">
                    {actions.map((a) => (
                      <li key={a.key}>
                        <span>{a.text}</span>
                        <Link to={a.to} aria-label={`${a.cta}: ${a.text}`}>
                          {a.cta} →
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
              <section className="overview-figures" aria-label={t('overview.figures')}>
                <h2 className="section-title">{t('overview.last', { n: o.periodDays })}</h2>
                <div className="stats">
                  <Stat label={t('overview.completedVisits')} value={o.completedVisits} previous={o.completedVisitsPrevious} />
                  <Stat label={t('overview.newCustomers')} value={o.newCustomers} previous={o.newCustomersPrevious} />
                  <Stat label={t('overview.returning')} value={o.returningCustomers} previous={o.returningCustomersPrevious} />
                </div>
                <CountedAt at={o.generatedAt} />
              </section>
              {o.totalCustomers > 0 && (
                <div className="overview-status">
                  <Card title={t('overview.now')} action={<Link to="/customers">{t('customers.count', { n: o.totalCustomers })}</Link>}>
                    <StatusBars o={o} />
                  </Card>
                </div>
              )}
              <div className="overview-chart">
                <Card title={t('overview.perWeek')}>
                  <WeeklyVisits weeks={o.weeks} timezone={business.timezone} />
                </Card>
              </div>
            </div>
          )
        }}
      </Load>
    </>
  )
}

/** Most messages point to one of these two, so they are asked before the first message. Both can wait. */
function ContactLinks() {
  const { t } = useI18n()
  const data = useApi<{ settings: TenantSettings }>('/business/settings')
  const { busy, error, run } = useAction()
  const [state, setState] = useState<'same' | 'changed' | 'saved'>('same')
  return (
    <Card title={t('onboarding.links')}>
      <Load {...data}>
        {({ settings }) => (
          <form
            className="stack"
            onChange={() => setState('changed')}
            onSubmit={(e) => {
              e.preventDefault()
              const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
              void run(async () => {
                const now = await api.get<{ settings: TenantSettings }>('/business/settings')
                await api.put('/business/settings', { ...now.settings, contact: { ...now.settings.contact, ...f } })
              }).then((ok) => ok && setState('saved'))
            }}
          >
            <p>{t('onboarding.linksBody')}</p>
            <TextField label={t('settings.bookingUrl')} name="bookingUrl" type="url" placeholder="https://" defaultValue={settings.contact.bookingUrl} error={error?.fields['contact.bookingUrl']} />
            <TextField label={t('settings.reviewUrl')} name="reviewUrl" type="url" placeholder="https://" defaultValue={settings.contact.reviewUrl} error={error?.fields['contact.reviewUrl']} />
            <ErrorNotice error={error} />
            {state === 'saved' && <Notice tone="good">{t('common.saved')}</Notice>}
            {state === 'changed' && (
              <div className="actions">
                <Button type="submit" variant="secondary" busy={busy}>
                  {t('common.save')}
                </Button>
              </div>
            )}
          </form>
        )}
      </Load>
    </Card>
  )
}

/** Says early that a plan ends or is nearly full, to those who can do something about it. */
function PlanNotice() {
  const { t, date, number } = useI18n()
  const { can } = useBusiness()
  const { data: d } = useApi<PlanData>(can('settings.write') ? '/business/plan' : null)
  if (!d) return null
  const soon = !d.ended && d.validUntil && Date.parse(d.validUntil) - Date.now() < ENDING_DAYS * 86_400_000
  const full = LIMIT_KEYS.find((k) => k !== 'members' && d.limits[k] !== null && d.used[k] >= d.limits[k] * 0.9)
  if (!d.ended && !soon && !full) return null
  return (
    <Notice tone="warn" action={<ButtonLink to="/settings/plan" variant="secondary">{t('plan.see')}</ButtonLink>}>
      {d.ended
        ? t('plan.ended', { plan: t(`plan.${d.ended}`), date: date(lastDay(d.validUntil!), 'UTC') })
        : soon
          ? t(d.trial ? 'plan.trialEnds' : 'plan.endsSoon', { plan: t(`plan.${d.plan}`), date: date(lastDay(d.validUntil!), 'UTC') })
          : `${t(`plan.limit.${full!}`)}: ${t('plan.usedOf', { used: number(d.used[full!]), max: number(d.limits[full!]!) })}`}
    </Notice>
  )
}

export function OnboardingPage() {
  const { t } = useI18n()
  const { business, refresh } = useBusiness()
  const catalog = useApi<Catalog>('/business/catalog')
  const [adding, setAdding] = useState('')
  const { busy, error, run } = useAction()
  const finish = (to: string) =>
    void run(async () => {
      await api.post('/business/onboarded')
      await refresh()
      setTarget(to)
    })
  const [target, setTarget] = useState<string | null>(null)
  if (target) return <Navigate to={target} replace />
  return (
    <>
      <PageHead title={t('onboarding.title', { business: business.name })} />
      <div className="stack-lg">
        <Card title={t('onboarding.services')}>
          <p>{t('onboarding.servicesBody')}</p>
          <Load {...catalog}>
            {(c) => (
              <div className="stack">
                {c.services.map((s) => (
                  <ServiceRow key={s.id} service={s} onSaved={catalog.reload} />
                ))}
                <form
                  className="inline-form"
                  onSubmit={(e) => {
                    e.preventDefault()
                    void run(async () => {
                      await api.post('/business/services', { name: adding, returnIntervalDays: null })
                      setAdding('')
                      catalog.reload()
                    })
                  }}
                >
                  <TextField label={t('services.add')} value={adding} onChange={(e) => setAdding(e.target.value)} maxLength={100} required />
                  <Button type="submit" variant="secondary" busy={busy}>
                    {t('common.add')}
                  </Button>
                </form>
              </div>
            )}
          </Load>
        </Card>
        <ContactLinks />
        <Card title={t('onboarding.customers')}>
          <p>{t('onboarding.customersBody')}</p>
          {error && <Notice tone="bad">{t('error.generic')}</Notice>}
          <div className="actions">
            <Button busy={busy} onClick={() => finish('/customers/import')}>
              {t('customers.import')}
            </Button>
            <Button variant="secondary" busy={busy} onClick={() => finish('/')}>
              {t('onboarding.later')}
            </Button>
          </div>
        </Card>
      </div>
    </>
  )
}
