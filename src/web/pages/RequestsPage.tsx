import { useState } from 'react'
import { Link } from 'react-router'
import type { DayPart } from '../../shared/constants'
import { parseDateTime } from '../../shared/domain/datetime'
import { Button, Card, Confirm, Dialog, Empty, ErrorNotice, Load, Notice, PageHead, SelectField, TextField } from '../components/ui'
import { api } from '../lib/api'
import { useAction, useApi } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { useBusiness } from '../lib/session'
import type { Catalog } from '../lib/types'

interface Request {
  id: string
  customerId: string
  customerName: string
  phone: string | null
  email: string | null
  serviceId: string | null
  serviceName: string | null
  day: string
  part: DayPart
  note: string
  createdAt: string
}

/** Where the time field starts. Only a proposal; the team knows what is free. */
const START: Record<DayPart, string> = { any: '10:00', morning: '10:00', afternoon: '14:00', evening: '18:00' }

export function RequestsPage() {
  const { t, date } = useI18n()
  const { can } = useBusiness()
  const data = useApi<{ requests: Request[] }>('/customers/requests')
  const catalog = useApi<Catalog>('/business/catalog')
  const [dialog, setDialog] = useState<{ type: 'plan' | 'decline'; request: Request } | null>(null)
  const [planned, setPlanned] = useState<string | null>(null)
  const decline = useAction()
  const done = (name: string | null) => {
    setDialog(null)
    setPlanned(name)
    data.reload()
  }
  return (
    <>
      <PageHead title={t('requests.title')} back={{ to: '/customers', label: t('nav.customers') }} />
      <div className="stack">
        <p className="hint">{t('requests.intro')}</p>
        {planned && <Notice tone="good">{t('requests.planned', { name: planned })}</Notice>}
        <Load {...data}>
          {(d) =>
            d.requests.length === 0 ? (
              <Empty>{t('requests.none')}</Empty>
            ) : (
              <Card>
                <ul className="rows">
                  {d.requests.map((r) => (
                    <li key={r.id} className="top">
                      <span>
                        <Link to={`/customers/${r.customerId}`}>{r.customerName}</Link>
                        <span>
                          <strong>{date(`${r.day}T12:00:00Z`, 'UTC')}</strong>, {t(`dayPart.${r.part}`).toLowerCase()}
                          {r.serviceName && ` · ${r.serviceName}`}
                        </span>
                        {r.note && <span className="pre">{r.note}</span>}
                        {r.phone ? <a href={`tel:${r.phone}`}>{r.phone}</a> : r.email && <a href={`mailto:${r.email}`}>{r.email}</a>}
                      </span>
                      {can('visits.write') && (
                        <div className="actions row-form">
                          <Button aria-label={`${t('requests.plan')}: ${r.customerName}`} onClick={() => setDialog({ type: 'plan', request: r })}>
                            {t('requests.plan')}
                          </Button>
                          <Button
                            variant="secondary"
                            aria-label={`${t('requests.decline')}: ${r.customerName}`}
                            onClick={() => {
                              decline.clear()
                              setDialog({ type: 'decline', request: r })
                            }}
                          >
                            {t('requests.decline')}
                          </Button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </Card>
            )
          }
        </Load>
      </div>
      {dialog?.type === 'plan' && <PlanDialog request={dialog.request} catalog={catalog.data} onClose={() => setDialog(null)} onSaved={() => done(dialog.request.customerName)} />}
      {dialog?.type === 'decline' && (
        <Confirm
          title={t('requests.declineTitle', { name: dialog.request.customerName })}
          body={t('requests.declineBody')}
          confirm={t('requests.decline')}
          busy={decline.busy}
          error={decline.error}
          onClose={() => setDialog(null)}
          onConfirm={() => void decline.run(() => api.post(`/customers/requests/${dialog.request.id}/decline`, {})).then((ok) => ok && done(null))}
        />
      )}
    </>
  )
}

function PlanDialog({ request: r, catalog, onClose, onSaved }: { request: Request; catalog?: Catalog; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n()
  const { business } = useBusiness()
  const { busy, error, run } = useAction()
  return (
    <Dialog title={t('requests.planTitle', { name: r.customerName })} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
          void run(() => api.post(`/customers/requests/${r.id}/plan`, { startAt: parseDateTime(f.start!, business.timezone), serviceId: f.service || null, staffId: f.staff || null })).then((ok) => ok && onSaved())
        }}
      >
        <p>{t('requests.planBody')}</p>
        <TextField label={t('visits.when')} name="start" type="datetime-local" defaultValue={`${r.day}T${START[r.part]}`} hint={business.timezone} error={error?.fields.startAt} required />
        <SelectField label={t('field.service')} name="service" defaultValue={r.serviceId ?? ''}>
          <option value="">{t('common.none')}</option>
          {catalog?.services
            .filter((s) => s.active || s.id === r.serviceId)
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
        </SelectField>
        {(catalog?.staff.length ?? 0) > 0 && (
          <SelectField label={t('field.staff')} name="staff" defaultValue="">
            <option value="">{t('common.none')}</option>
            {catalog?.staff
              .filter((s) => s.active)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </SelectField>
        )}
        <ErrorNotice error={error} />
        <div className="actions end">
          <Button variant="secondary" onClick={onClose}>
            {t('common.back')}
          </Button>
          <Button type="submit" busy={busy}>
            {t('requests.plan')}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
