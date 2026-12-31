import { Link } from 'react-router'
import type { Period, PlanKey } from '../../shared/plans'
import { CopyLink } from '../components/CopyLink'
import { lastDay, usePrice } from '../components/plans'
import { SecurityCards } from '../components/security'
import { Logo, SignOut } from '../components/Shell'
import { Badge, Card, Load, Notice, PageHead } from '../components/ui'
import { useApi } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'

export interface ResellerBusiness {
  id: string
  name: string
  plan: PlanKey
  price: number | null
  period: Period
  trial: boolean
  active: boolean
  own: boolean
  linkedAt: string
  validUntil: string | null
  commission: number
}
interface ResellerData {
  name: string
  url: string
  code: string
  percent: number
  months: number
  total: number
  businesses: ResellerBusiness[]
}

export function ResellerPage() {
  const { t } = useI18n()
  const { me, refresh } = useSession()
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
        <PageHead title={t('reseller.title')} />
        {me?.user.twoStep ? (
          <Overview />
        ) : (
          <div className="stack-lg">
            <Notice tone="warn">{t('error.reseller_two_step')}</Notice>
            <SecurityCards onChange={() => void refresh()} />
          </div>
        )}
      </main>
    </div>
  )
}

function Overview() {
  const { t, number, money } = useI18n()
  const data = useApi<ResellerData>('/reseller')
  return (
    <Load {...data}>
      {(d) => (
        <div className="stack-lg">
          <p>{t('reseller.intro', { name: d.name })}</p>
          <div className="stats">
            <div className="stat">
              <span>{t('reseller.businesses')}</span>
              <strong>{number(d.businesses.length)}</strong>
            </div>
            <div className="stat">
              <span>{t('reseller.commission')}</span>
              <strong>{money(d.total)}</strong>
              <small>{t('reseller.commissionHint', { percent: d.percent, months: d.months })}</small>
            </div>
          </div>
          <Card title={t('reseller.link')}>
            <CopyLink label={t('reseller.linkLabel')} url={d.url} hint={t('reseller.linkHint')} />
            <p className="hint">{t('reseller.code', { code: d.code })}</p>
          </Card>
          <Card title={t('reseller.businesses')}>
            <ResellerBusinesses businesses={d.businesses} />
          </Card>
        </div>
      )}
    </Load>
  )
}

export function ResellerBusinesses({ businesses }: { businesses: ResellerBusiness[] }) {
  const { t, date, money } = useI18n()
  const price = usePrice()
  if (businesses.length === 0) return <p>{t('reseller.none')}</p>
  return (
    <ul className="rows">
      {businesses.map((b) => (
        <li key={b.id} className="top">
          <span>
            <strong>{b.name}</strong>
            <small>
              {t('plan.current', { plan: t(`plan.${b.plan}`) })}
              {b.trial ? ` · ${t('plan.trial')}` : b.price !== null && ` · ${price(b.price, b.period)}`}
              {b.validUntil && ` · ${t(Date.parse(b.validUntil) > Date.now() ? 'plan.until' : 'plan.endedOn', { date: date(lastDay(b.validUntil), 'UTC') })}`}
            </small>
            <small>{t('reseller.since', { date: date(b.linkedAt) })}</small>
          </span>
          <span className="list-side">
            {b.own ? <small>{t('reseller.own')}</small> : <span>{t('plan.perMonth', { price: money(b.commission) })}</span>}
            {!b.active && <Badge tone="bad">{t('tenant.suspended')}</Badge>}
          </span>
        </li>
      ))}
    </ul>
  )
}
