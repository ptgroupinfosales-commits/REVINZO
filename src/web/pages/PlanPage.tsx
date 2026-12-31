import { useState } from 'react'
import { MODULES } from '../../shared/modules'
import { LIMIT_KEYS, PLAN_MODULES, type CatalogEntry, type Period, type PlanKey, type PlanLimits } from '../../shared/plans'
import { lastDay, listPrice, usePrice } from '../components/plans'
import { Badge, Button, Card, Confirm, ErrorNotice, Load, Notice, SelectField, TextField } from '../components/ui'
import { api } from '../lib/api'
import { useAction, useApi } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { useBusiness } from '../lib/session'

export interface PlanData {
  plan: PlanKey
  limits: PlanLimits
  validUntil: string | null
  ended: PlanKey | null
  requestedPlan: PlanKey | null
  requestedPeriod: Period
  price: number | null
  period: Period
  trial: boolean
  used: Record<keyof PlanLimits, number>
  plans: CatalogEntry[]
  /** Name of the reseller this business belongs to. */
  reseller: string | null
  /** Before this month, newest first. Months without messages are left out. */
  months: { month: string; messages: number }[]
}

/** What a plan adds, core modules left out: every business has those. */
const modulesOf = (p: CatalogEntry) => PLAN_MODULES.filter((k) => p.modules.includes(k))

export function PlanSettings() {
  const { t, number, date, month } = useI18n()
  const { can } = useBusiness()
  const data = useApi<PlanData>('/business/plan')
  const { busy, error, run } = useAction()
  const [done, setDone] = useState(false)
  const [period, setPeriod] = useState<Period>('month')
  const price = usePrice()
  const request = (plan: PlanKey | null, period: Period = 'month') =>
    void run(async () => {
      await api.post('/business/plan/request', { plan, period })
      data.reload()
    }).then((ok) => setDone(ok && plan !== null))
  return (
    <Load {...data}>
      {(d) => (
        <div className="stack-lg">
          <Card title={t('plan.current', { plan: t(`plan.${d.plan}`) })}>
            {d.ended && <Notice tone="warn">{t('plan.ended', { plan: t(`plan.${d.ended}`), date: date(lastDay(d.validUntil!), 'UTC') })}</Notice>}
            {!d.ended && d.trial && <p>{t('plan.trialHint')}</p>}
            {!d.ended && !d.trial && d.plan !== 'pilot' && d.price !== null && <p>{price(d.price, d.period)}</p>}
            {!d.ended && d.validUntil && <p>{t('plan.until', { date: date(lastDay(d.validUntil), 'UTC') })}</p>}
            {d.plan === 'pilot' && <p>{t('plan.pilotHint')}</p>}
            <ul className="status-bars month-bars">
              {LIMIT_KEYS.map((k) => {
                const max = d.limits[k]
                const full = max !== null && d.used[k] >= max
                return (
                  <li key={k}>
                    <span>{t(`plan.limit.${k}`)}</span>
                    <strong>{max === null ? number(d.used[k]) : t('plan.usedOf', { used: number(d.used[k]), max: number(max) })}</strong>
                    {max !== null && (
                      <span className="track" aria-hidden="true">
                        <span className={full ? 'attention' : undefined} style={{ width: `${Math.min(100, (d.used[k] / max) * 100)}%` }} />
                      </span>
                    )}
                    {full && <small>{t(`plan.full.${k}`)}</small>}
                  </li>
                )
              })}
            </ul>
            {d.months.length > 0 && (
              <details>
                <summary>{t('plan.history')}</summary>
                <ul className="rows">
                  {d.months.map((m) => (
                    <li key={m.month}>
                      <span>{month(m.month)}</span>
                      <strong>{number(m.messages)}</strong>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </Card>
          <ErrorNotice error={error} />
          {d.requestedPlan && (
            <Notice
              tone="good"
              action={
                can('settings.write') && (
                  <Button variant="secondary" busy={busy} onClick={() => request(null)}>
                    {t('plan.cancelRequest')}
                  </Button>
                )
              }
            >
              {t('plan.requested', { plan: t(`plan.${d.requestedPlan}`) })} {d.requestedPeriod === 'year' && t('plan.requestedYear')} {done && t('plan.requestedHint')}
            </Notice>
          )}
          <section>
            <h2 className="section-title">{t('plan.compare')}</h2>
            <Notice>{t('plan.compareHint')}</Notice>
            {d.plans.some((p) => p.priceYear !== null) && (
              <div className="filters">
                <SelectField label={t('plan.period')} value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
                  <option value="month">{t('plan.period.month')}</option>
                  <option value="year">{t('plan.period.year')}</option>
                </SelectField>
              </div>
            )}
            <ul className="plans">
              {d.plans.map((entry, i) => {
                const p = entry.plan
                const previous = d.plans[i - 1]
                // "Everything in …" only when it is true: an administrator can put the modules together freely.
                const before = previous && modulesOf(previous).every((k) => entry.modules.includes(k)) ? previous : undefined
                const added = modulesOf(entry).filter((k) => !before?.modules.includes(k))
                const list = listPrice(entry, period)
                // A plan that is only sold per month shows and requests that.
                const shown: Period = list === null ? 'month' : period
                return (
                  <li key={p} className="card">
                    <div className="card-head">
                      <h3>{t(`plan.${p}`)}</h3>
                      {d.plan === p && <Badge tone="good">{t('plan.yours')}</Badge>}
                    </div>
                    <p className="price">{price(list ?? entry.priceMonth, shown)}</p>
                    <ul className="facts-list">
                      {LIMIT_KEYS.map((k) => (
                        <li key={k}>{entry[k] === null ? t(`plan.no.${k}`) : t(`plan.up.${k}`, { max: number(entry[k]) })}</li>
                      ))}
                    </ul>
                    {before && <p className="hint">{t(added.length ? 'plan.allOf' : 'plan.sameAs', { plan: t(`plan.${before.plan}`) })}</p>}
                    <ul className="facts-list">
                      {added.map((k) => (
                        <li key={k}>
                          {MODULES[k].name}
                          <small>{t(`module.${k}`)}</small>
                        </li>
                      ))}
                    </ul>
                    {can('settings.write') && entry.offered && (d.plan !== p || (!d.trial && p !== 'free' && d.period !== shown) || (d.trial && p !== 'free')) && !(d.requestedPlan === p && d.requestedPeriod === shown) && (
                      <Button variant="secondary" busy={busy} aria-label={`${t('plan.request')}: ${t(`plan.${p}`)}`} onClick={() => request(p, shown)}>
                        {t('plan.request')}
                      </Button>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
          <ResellerCard name={d.reseller} onChange={data.reload} />
        </div>
      )}
    </Load>
  )
}

/** The business decides who sees its plan. It can leave at any time. */
function ResellerCard({ name, onChange }: { name: string | null; onChange: () => void }) {
  const { t } = useI18n()
  const { can } = useBusiness()
  const { busy, error, run } = useAction()
  const [code, setCode] = useState('')
  const [leaving, setLeaving] = useState(false)
  if (!name && !can('settings.write')) return null
  return (
    <Card title={t('plan.reseller')}>
      <p>{name ? t('plan.resellerYours', { name }) : t('plan.resellerNone')}</p>
      <p className="hint">{t('plan.resellerSees')}</p>
      {can('settings.write') &&
        (name ? (
          <div className="actions">
            <Button variant="secondary" onClick={() => setLeaving(true)}>
              {t('plan.resellerLeave')}
            </Button>
          </div>
        ) : (
          <form
            className="inline-form"
            onSubmit={(e) => {
              e.preventDefault()
              void run(() => api.post('/business/reseller', { code: code.trim() })).then((ok) => ok && onChange())
            }}
          >
            <TextField label={t('plan.resellerCode')} value={code} onChange={(e) => setCode(e.target.value)} maxLength={40} error={error?.fields.code} required />
            <Button type="submit" variant="secondary" busy={busy}>
              {t('plan.resellerJoin')}
            </Button>
          </form>
        ))}
      {!leaving && <ErrorNotice error={error} />}
      {leaving && (
        <Confirm
          title={t('plan.resellerLeave')}
          body={t('plan.resellerLeaveBody')}
          confirm={t('plan.resellerLeave')}
          busy={busy}
          error={error}
          onClose={() => setLeaving(false)}
          onConfirm={() =>
            void run(() => api.delete('/business/reseller')).then((ok) => {
              if (!ok) return
              setLeaving(false)
              onChange()
            })
          }
        />
      )}
    </Card>
  )
}
