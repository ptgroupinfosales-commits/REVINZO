import { LOCALES } from '../../shared/constants'
import { GrowthTabs } from '../components/GrowthTabs'
import { CountedAt } from '../components/shared'
import { Card, Empty, Load, PageHead } from '../components/ui'
import { useApi } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import type { ReportGroup, Reports } from '../lib/types'

/** Below this a percentage would look more certain than it is. */
const ENOUGH = 10

export function ReportsPage() {
  const { t, number } = useI18n()
  const data = useApi<Reports>('/reports')
  return (
    <>
      <PageHead title={t('nav.growth')} />
      <GrowthTabs current="reports" />
      <Load {...data}>
        {(d) => {
          if (d.months.every((m) => m.visits === 0)) return <Empty>{t('reports.empty')}</Empty>
          return (
            <div className="stack-lg">
              <p>{t('reports.intro')}</p>
              <div className="split">
                <Card title={t('reports.months')}>
                  <Months d={d} />
                </Card>
                <div className="stack-lg">
                  <Card title={t('reports.firstVisit')}>
                    <Share counted={d.firstVisits.counted} returned={d.firstVisits.returned} days={d.returnDays} big />
                    <p className="hint">{t('reports.recentLeftOut', { days: d.returnDays })}</p>
                  </Card>
                  {d.messages.length > 0 && (
                    <Card title={t('reports.messages')}>
                      <ul className="rows">
                        {d.messages.map((m) => (
                          <li key={m.kind}>
                            <span>
                              {t(`kind.${m.kind}`)}
                              <small>{t('reports.messageResult', { sent: number(m.sent), visited: number(m.visited), days: d.messageDays })}</small>
                            </span>
                          </li>
                        ))}
                      </ul>
                      <p className="hint">{t('reports.messagesHint')}</p>
                    </Card>
                  )}
                </div>
              </div>
              <div className="split">
                <Groups title={t('reports.services')} rows={d.services} days={d.returnDays} />
                <Groups title={t('reports.staff')} rows={d.staff} days={d.returnDays} />
              </div>
              <CountedAt at={d.countedAt} />
            </div>
          )
        }}
      </Load>
    </>
  )
}

function Months({ d }: { d: Reports }) {
  const { t, number, language } = useI18n()
  const top = Math.max(...d.months.map((m) => m.visits))
  const name = new Intl.DateTimeFormat(LOCALES[language], { month: 'long', year: 'numeric', timeZone: 'UTC' })
  return (
    <ul className="status-bars month-bars">
      {/* A young business does not need a list of empty months. */}
      {d.months.slice(d.months.findIndex((m) => m.visits > 0)).toReversed().map((m) => (
        <li key={m.month}>
          <span>{name.format(new Date(`${m.month}-15T12:00:00Z`))}</span>
          <strong>{number(m.visits)}</strong>
          <span className="track" aria-hidden="true">
            {m.visits > 0 && <span style={{ width: `${(m.visits / top) * 100}%` }} />}
          </span>
          <small>{t('reports.monthDetail', { customers: number(m.customers), fresh: number(m.newCustomers) })}</small>
        </li>
      ))}
    </ul>
  )
}

function Share({ counted, returned, days, big }: { counted: number; returned: number; days: number; big?: boolean }) {
  const { t, number } = useI18n()
  if (counted < ENOUGH) return big ? <p>{t('reports.tooFew')}</p> : <small>{t('reports.tooFew')}</small>
  const text = t('reports.returned', { returned: number(returned), counted: number(counted), days })
  const percent = `${number((returned / counted) * 100)}%`
  return big ? (
    <p className="big">
      <strong>{percent}</strong> {text}
    </p>
  ) : (
    <small>
      {percent} · {text}
    </small>
  )
}

function Groups({ title, rows, days }: { title: string; rows: ReportGroup[]; days: number }) {
  const { t } = useI18n()
  if (rows.length === 0) return null
  return (
    <Card title={title}>
      <p className="hint">{t('reports.groupHint', { days })}</p>
      <ul className="rows">
        {rows.map((r, i) => (
          <li key={i}>
            <span>
              {r.name}
              <Share counted={r.counted} returned={r.returned} days={days} />
            </span>
            <span className="list-side">
              <span>{t('overview.visitsCount', { n: r.visits })}</span>
              <small>{t('customers.count', { n: r.customers })}</small>
            </span>
          </li>
        ))}
      </ul>
    </Card>
  )
}
