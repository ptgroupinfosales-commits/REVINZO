import { useState } from 'react'
import { Link } from 'react-router'
import type { MessageKey } from '../../shared/i18n'
import { useI18n } from '../lib/i18n'
import { useBusiness } from '../lib/session'
import type { Overview } from '../lib/types'
import { Button, Card } from './ui'

/** Leads a new owner through the set-up. Goes away once everything is done, or when they hide it. */
export function GettingStarted({ o }: { o: Overview }) {
  const { t } = useI18n()
  const { business, can, has } = useBusiness()
  const key = `revinzo.setup-hidden.${business.id}`
  const [hidden, setHidden] = useState(() => localStorage.getItem(key) === '1')
  const steps: { text: MessageKey; to: string; done: boolean; show?: boolean }[] = [
    { text: 'start.customers', to: '/customers/import', done: o.totalCustomers > 0 },
    { text: 'start.visits', to: '/customers/import', done: o.setup.visits },
    { text: 'start.booking', to: '/settings', done: o.setup.booking },
    { text: 'start.consent', to: '/qr', done: o.setup.consent, show: has('qr') },
    { text: 'start.care', to: '/growth/care', done: o.setup.care, show: has('care') },
    { text: 'start.loyalty', to: '/growth/loyalty', done: o.setup.loyalty, show: has('loyalty') },
    { text: 'start.campaign', to: '/campaigns/new', done: o.setup.campaign },
  ]
  const shown = steps.filter((s) => s.show !== false)
  const done = shown.filter((s) => s.done).length
  if (hidden || !can('settings.write') || done === shown.length) return null
  return (
    <div className="overview-start">
      <Card
        title={t('start.title')}
        action={
          <Button
            variant="quiet"
            onClick={() => {
              localStorage.setItem(key, '1')
              setHidden(true)
            }}
          >
            {t('start.hide')}
          </Button>
        }
      >
        <p className="hint">{t('start.progress', { done, total: shown.length })}</p>
        <div className="track" aria-hidden="true">
          <span style={{ width: `${(done / shown.length) * 100}%` }} />
        </div>
        <ol className="steps">
          {shown.map((s) => (
            <li key={s.text} className={s.done ? 'done' : undefined}>
              <span className="tick" aria-hidden="true">
                {s.done ? '✓' : ''}
              </span>
              {s.done ? (
                <span>
                  {t(s.text)} <small>({t('start.done')})</small>
                </span>
              ) : (
                <Link to={s.to}>{t(s.text)}</Link>
              )}
            </li>
          ))}
        </ol>
      </Card>
    </div>
  )
}
