import { useNavigate } from 'react-router'
import { BUSINESS_TYPES, COUNTRY_CODES, LANGUAGES } from '../../shared/constants'
import { Badge, Button, Card, ErrorNotice, Load, PageHead, SelectField, TextField } from '../components/ui'
import { api } from '../lib/api'
import { useAction, useApi } from '../lib/hooks'
import { LANGUAGE_NAMES, useI18n } from '../lib/i18n'
import { useBusiness } from '../lib/session'
import type { BusinessList } from '../lib/types'

/** All businesses of one person side by side. The data of each stays separate. */
export function BusinessesPage() {
  const { t, number } = useI18n()
  const { me, business, refresh } = useBusiness()
  const navigate = useNavigate()
  const data = useApi<BusinessList>('/auth/businesses')
  const { busy, error, run } = useAction()
  const open = (id: string, to: string) =>
    void run(async () => {
      if (id !== business.id) await api.post('/auth/switch', { tenantId: id })
      await navigate(to)
      await refresh()
    })
  return (
    <>
      <PageHead title={t('businesses.title')} />
      <div className="stack-lg">
        <p>{t('businesses.intro')}</p>
        <ErrorNotice error={error} />
        <Load {...data}>
          {(d) => (
            <div className="business-cards">
              {d.businesses.map((b) => (
                <Card key={b.id} title={b.name} action={b.id === business.id ? <Badge tone="good">{t('businesses.open')}</Badge> : b.status !== 'active' ? <Badge tone="warn">{t('tenant.suspended')}</Badge> : undefined}>
                  <div className="stack">
                    <p className="hint">{t(`role.${b.role}`)}</p>
                    {b.figures && (
                      <>
                        <dl className="figures">
                          <div>
                            <dt>{t('nav.customers')}</dt>
                            <dd>{number(b.figures.customers)}</dd>
                          </div>
                          <div>
                            <dt>{t('businesses.visits', { days: d.periodDays })}</dt>
                            <dd>
                              {number(b.figures.visits)} <small>{t('overview.previous', { n: number(b.figures.visitsPrevious) })}</small>
                            </dd>
                          </div>
                        </dl>
                        <ul className="facts-list">
                          {b.figures.approvals > 0 && <li>{t('businesses.approvals', { n: b.figures.approvals })}</li>}
                          {b.figures.checkins > 0 && <li>{t('todo.checkins', { n: b.figures.checkins })}</li>}
                          {b.figures.complaints > 0 && <li>{t('todo.feedback', { n: b.figures.complaints })}</li>}
                          {b.figures.sendingPaused === 1 && <li>{t('platform.paused')}</li>}
                        </ul>
                      </>
                    )}
                    {b.status === 'active' && (
                      <div className="actions">
                        <Button variant="secondary" busy={busy} aria-label={`${t('businesses.go')}: ${b.name}`} onClick={() => open(b.id, '/')}>
                          {t('businesses.go')}
                        </Button>
                      </div>
                    )}
                  </div>
                </Card>
              ))}
            </div>
          )}
        </Load>
        {me.businesses.some((b) => b.role === 'owner' && b.status === 'active') && (
          <NewBusiness
            onCreated={() =>
              void run(async () => {
                await navigate('/')
                await refresh()
              })
            }
          />
        )}
      </div>
    </>
  )
}

function NewBusiness({ onCreated }: { onCreated: () => void }) {
  const { t, language } = useI18n()
  const { me, business } = useBusiness()
  const { busy, error, run } = useAction()
  const names = new Intl.DisplayNames(language, { type: 'region' })
  return (
    <details className="card">
      <summary>{t('businesses.add')}</summary>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          const f = Object.fromEntries(new FormData(e.currentTarget))
          void run(() => api.post('/auth/businesses', { ...f, timezone: business.timezone })).then((ok) => ok && onCreated())
        }}
      >
        <p className="hint">{t('businesses.addHint')}</p>
        {!me.user.emailVerified && <p className="hint">{t('error.email_not_verified')}</p>}
        <TextField label={t('field.businessName')} name="name" maxLength={100} required />
        <div className="cols">
          <SelectField label={t('field.businessType')} name="businessType" defaultValue={business.businessType}>
            {BUSINESS_TYPES.map((b) => (
              <option key={b} value={b}>
                {t(`businessType.${b}`)}
              </option>
            ))}
          </SelectField>
          <SelectField label={t('field.country')} name="country" defaultValue={business.country}>
            {COUNTRY_CODES.map((c) => (
              <option key={c} value={c}>
                {names.of(c)}
              </option>
            ))}
          </SelectField>
          <SelectField label={t('field.customerLanguage')} name="defaultLanguage" defaultValue={business.defaultLanguage}>
            {LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {LANGUAGE_NAMES[l]}
              </option>
            ))}
          </SelectField>
        </div>
        <ErrorNotice error={error} />
        <div className="actions">
          <Button type="submit" busy={busy}>
            {t('auth.createBusiness')}
          </Button>
        </div>
      </form>
    </details>
  )
}
