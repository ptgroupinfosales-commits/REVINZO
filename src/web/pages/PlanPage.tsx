import { useState } from 'react'
import { isBuilt, MODULES, MODULE_KEYS, moduleDef, type ModuleKey } from '../../shared/modules'
import { OFFERED_PLANS, PLANS, type PlanKey } from '../../shared/plans'
import { Badge, Button, Card, ErrorNotice, Load, Notice } from '../components/ui'
import { api } from '../lib/api'
import { useAction, useApi } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { useBusiness } from '../lib/session'

type Limit = 'customers' | 'members' | 'messagesPerMonth'
const LIMITS: Limit[] = ['customers', 'members', 'messagesPerMonth']
interface PlanData {
  plan: PlanKey
  validUntil: string | null
  ended: PlanKey | null
  requestedPlan: PlanKey | null
  used: Record<Limit, number>
}

/** The last day that still counts: the stored moment is the start of the day after. */
export const lastDay = (validUntil: string) => new Date(Date.parse(validUntil) - 1).toISOString()

/** Built modules a plan adds, core ones left out: every business has those. */
const modulesOf = (plan: PlanKey): ModuleKey[] => MODULE_KEYS.filter((k) => PLANS[plan].modules.includes(k) && !moduleDef(k).core && isBuilt(k))

export function PlanSettings() {
  const { t, number, date } = useI18n()
  const { can } = useBusiness()
  const data = useApi<PlanData>('/business/plan')
  const { busy, error, run } = useAction()
  const [done, setDone] = useState(false)
  const request = (plan: PlanKey | null) =>
    void run(async () => {
      await api.post('/business/plan/request', { plan })
      data.reload()
    }).then((ok) => setDone(ok && plan !== null))
  return (
    <Load {...data}>
      {(d) => (
        <div className="stack-lg">
          <Card title={t('plan.current', { plan: t(`plan.${d.plan}`) })}>
            {d.ended && <Notice tone="warn">{t('plan.ended', { plan: t(`plan.${d.ended}`), date: date(lastDay(d.validUntil!), 'UTC') })}</Notice>}
            {!d.ended && d.validUntil && <p>{t('plan.until', { date: date(lastDay(d.validUntil), 'UTC') })}</p>}
            {d.plan === 'pilot' && <p>{t('plan.pilotHint')}</p>}
            <ul className="status-bars month-bars">
              {LIMITS.map((k) => {
                const max = PLANS[d.plan][k]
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
              {t('plan.requested', { plan: t(`plan.${d.requestedPlan}`) })} {done && t('plan.requestedHint')}
            </Notice>
          )}
          <section>
            <h2 className="section-title">{t('plan.compare')}</h2>
            <p className="hint">{t('plan.compareHint')}</p>
            <ul className="plans">
              {OFFERED_PLANS.map((p, i) => {
                const before = OFFERED_PLANS[i - 1]
                const added = modulesOf(p).filter((k) => !before || !modulesOf(before).includes(k))
                return (
                  <li key={p} className="card">
                    <div className="card-head">
                      <h3>{t(`plan.${p}`)}</h3>
                      {d.plan === p && <Badge tone="good">{t('plan.yours')}</Badge>}
                    </div>
                    <ul className="facts-list">
                      {LIMITS.map((k) => (
                        <li key={k}>{PLANS[p][k] === null ? t(`plan.no.${k}`) : t(`plan.up.${k}`, { max: number(PLANS[p][k]) })}</li>
                      ))}
                    </ul>
                    {before && <p className="hint">{t(added.length ? 'plan.allOf' : 'plan.sameAs', { plan: t(`plan.${before}`) })}</p>}
                    <ul className="facts-list">
                      {added.map((k) => (
                        <li key={k}>{MODULES[k].name}</li>
                      ))}
                    </ul>
                    {can('settings.write') && d.plan !== p && d.requestedPlan !== p && (
                      <Button variant="secondary" busy={busy} aria-label={`${t('plan.request')}: ${t(`plan.${p}`)}`} onClick={() => request(p)}>
                        {t('plan.request')}
                      </Button>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        </div>
      )}
    </Load>
  )
}
