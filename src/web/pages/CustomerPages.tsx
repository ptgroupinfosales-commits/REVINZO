import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { APPOINTMENT_STATUSES, CHANNELS, LANGUAGES, LOCALES, PURPOSES, type AppointmentStatus, type Channel, type Purpose } from '../../shared/constants'
import { parseDateTime } from '../../shared/domain/datetime'
import type { CustomerInput } from '../../shared/schemas'
import { CustomerLoyalty } from '../components/CustomerLoyalty'
import { Explanation, MessageStatus, StatusBadge } from '../components/shared'
import { Badge, Button, ButtonLink, Card, Confirm, Dialog, Empty, ErrorNotice, Load, Notice, PageHead, SelectField, TextArea, TextField } from '../components/ui'
import { api, type ApiFailure } from '../lib/api'
import { useAction, useApi, useDebounced } from '../lib/hooks'
import { LANGUAGE_NAMES, useI18n } from '../lib/i18n'
import { toLocalInput } from '../lib/local-time'
import { useBusiness } from '../lib/session'
import type { Catalog, CustomerDetail, CustomerList, ImportDetail, ImportSummary } from '../lib/types'

const FILTERS = ['due', 'inactive', 'booked', 'unresolved', 'active', 'no_visits'] as const

export function CustomersPage() {
  const { t, date } = useI18n()
  const { business, can } = useBusiness()
  const [params, setParams] = useSearchParams()
  const [q, setQ] = useState(params.get('q') ?? '')
  const search = useDebounced(q, 250)
  const [page, setPage] = useState(1)
  const status = params.get('status') ?? ''
  const tag = params.get('tag') ?? ''
  const list = useApi<CustomerList>(`/customers?${new URLSearchParams({ q: search, status, tag, page: String(page) }).toString()}`)
  const filter = (key: string, value: string) => {
    setPage(1)
    setParams((p) => {
      if (value) p.set(key, value)
      else p.delete(key)
      return p
    })
  }
  return (
    <>
      <PageHead title={t('nav.customers')}>
        {can('customers.import') && (
          <ButtonLink to="/customers/import" variant="secondary">
            {t('customers.import')}
          </ButtonLink>
        )}
        {can('customers.export') && (
          <a className="btn btn-secondary" href="/api/customers/export.csv" download>
            {t('customers.export')}
          </a>
        )}
        <ButtonLink to="/customers/new">{t('customers.add')}</ButtonLink>
      </PageHead>
      <div className="filters">
        <TextField
          label={t('customers.search')}
          type="search"
          value={q}
          onChange={(e) => {
            setPage(1)
            setQ(e.target.value)
          }}
        />
        <SelectField label={t('field.status')} value={status} onChange={(e) => filter('status', e.target.value)}>
          <option value="">{t('common.all')}</option>
          {FILTERS.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
        </SelectField>
        {(list.data?.tags.length ?? 0) > 0 && (
          <SelectField label={t('field.tag')} value={tag} onChange={(e) => filter('tag', e.target.value)}>
            <option value="">{t('common.all')}</option>
            {list.data?.tags.map((x) => (
              <option key={x.tag} value={x.tag}>
                {x.tag} ({x.count})
              </option>
            ))}
          </SelectField>
        )}
      </div>
      <Load {...list}>
        {(d) =>
          d.customers.length === 0 ? (
            <Empty action={!search && !status && !tag && <ButtonLink to="/customers/new">{t('customers.add')}</ButtonLink>}>{t(search || status || tag ? 'customers.noMatch' : 'customers.none')}</Empty>
          ) : (
            <>
              <div className="list-head">
                <p className="hint" role="status">
                  {t('customers.count', { n: d.total })}
                </p>
                <span className="actions">
                  <Link to="/customers/requests">{t('requests.title')}</Link>
                  <Link to="/customers/duplicates">{t('customers.duplicates')}</Link>
                </span>
              </div>
              <ul className="list">
                {d.customers.map((c) => (
                  <li key={c.id}>
                    <Link to={`/customers/${c.id}`}>
                      <span className="list-main">
                        <strong>
                          {c.firstName} {c.lastName}
                        </strong>
                        <small>{c.phone ?? c.email ?? t('customers.noContact')}</small>
                        {c.retention.lastVisitAt && <small>{t('customers.lastVisit', { date: date(c.retention.lastVisitAt, business.timezone) })}</small>}
                      </span>
                      <StatusBadge status={c.retention.status} />
                    </Link>
                  </li>
                ))}
              </ul>
              {d.total > d.pageSize && (
                <div className="pager">
                  <Button variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>
                    {t('common.previous')}
                  </Button>
                  <span>{t('common.page', { page, pages: Math.ceil(d.total / d.pageSize) })}</span>
                  <Button variant="secondary" disabled={page * d.pageSize >= d.total} onClick={() => setPage(page + 1)}>
                    {t('common.next')}
                  </Button>
                </div>
              )}
            </>
          )
        }
      </Load>
    </>
  )
}

interface DuplicateGroup {
  value: string
  members: { id: string; name: string; visits: number }[]
}

export function DuplicatesPage() {
  const { t } = useI18n()
  const data = useApi<{ groups: DuplicateGroup[] }>('/customers/duplicates')
  return (
    <>
      <PageHead title={t('customers.duplicates')} back={{ to: '/customers', label: t('nav.customers') }} />
      <Load {...data}>
        {(d) =>
          d.groups.length === 0 ? (
            <Empty>{t('customers.noDuplicates')}</Empty>
          ) : (
            <div className="stack">
              <p className="hint">{t('customers.duplicatesHint')}</p>
              {d.groups.map((g) => (
                <DuplicateCard key={`${g.value}:${g.members.map((m) => m.id).join()}`} group={g} onMerged={data.reload} />
              ))}
            </div>
          )
        }
      </Load>
    </>
  )
}

/** Merges one profile at a time, so a person can stop when two people really do share a phone. */
function DuplicateCard({ group, onMerged }: { group: DuplicateGroup; onMerged: () => void }) {
  const { t } = useI18n()
  const { can } = useBusiness()
  const [asking, setAsking] = useState<{ keep: DuplicateGroup['members'][number]; other: DuplicateGroup['members'][number] } | null>(null)
  const { busy, error, run, clear } = useAction()
  // The profile with the most visits is the likely main one.
  const [first, ...others] = [...group.members].sort((a, b) => b.visits - a.visits)
  const [keepId, setKeepId] = useState(first!.id)
  const keep = group.members.find((m) => m.id === keepId)!
  return (
    <Card title={group.value}>
      <ul className="rows">
        {[first!, ...others].map((m) => (
          <li key={m.id}>
            <span>
              <Link to={`/customers/${m.id}`}>{m.name}</Link>
              <small>{t('overview.visitsCount', { n: m.visits })}</small>
            </span>
            {can('customers.merge') &&
              (m.id === keepId ? (
                <Badge tone="good">{t('merge.kept')}</Badge>
              ) : (
                <span className="actions">
                  <Button variant="quiet" aria-label={t('merge.keepThis', { name: m.name })} onClick={() => setKeepId(m.id)}>
                    {t('merge.keep')}
                  </Button>
                  <Button
                    variant="secondary"
                    aria-label={t('merge.mergeThis', { name: m.name })}
                    onClick={() => {
                      clear()
                      setAsking({ keep, other: m })
                    }}
                  >
                    {t('merge.merge')}
                  </Button>
                </span>
              ))}
          </li>
        ))}
      </ul>
      {asking && (
        <Confirm
          title={t('merge.title')}
          body={t('merge.body', { keep: asking.keep.name, other: asking.other.name })}
          confirm={t('merge.confirm')}
          danger
          busy={busy}
          error={error}
          onClose={() => setAsking(null)}
          onConfirm={() =>
            void run(async () => {
              await api.post(`/customers/${asking.keep.id}/merge`, { otherId: asking.other.id })
              setAsking(null)
              onMerged()
            })
          }
        />
      )}
    </Card>
  )
}

const MONTHS = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'))

function CustomerForm({ initial, busy, error, onSubmit }: { initial?: CustomerDetail['customer']; busy: boolean; error: ApiFailure | null; onSubmit: (c: CustomerInput) => void }) {
  const { t, language } = useI18n()
  const catalog = useApi<Catalog>('/business/catalog')
  const [last, setLast] = useState<CustomerInput | null>(null)
  const duplicates = error?.code === 'duplicate_customer' ? ((error.details as { duplicates: { id: string; name: string }[] }).duplicates ?? []) : null
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
    const value: CustomerInput = {
      firstName: f.firstName!,
      lastName: f.lastName,
      email: f.email,
      phone: f.phone,
      language: (f.language || null) as CustomerInput['language'],
      preferredStaffId: f.staff || null,
      birthday: f.birthMonth && f.birthDay ? `${f.birthMonth}-${f.birthDay.padStart(2, '0')}` : null,
      notes: f.notes,
      tags: f.tags!.split(',').map((x) => x.trim()).filter(Boolean),
    }
    setLast(value)
    onSubmit(value)
  }
  return (
    <form className="card stack" onSubmit={submit}>
      <div className="cols">
        <TextField label={t('field.firstName')} name="firstName" defaultValue={initial?.firstName} maxLength={100} required />
        <TextField label={t('field.lastName')} name="lastName" defaultValue={initial?.lastName} maxLength={100} />
      </div>
      <div className="cols">
        <TextField label={t('field.phone')} name="phone" type="tel" defaultValue={initial?.phone ?? ''} error={error?.fields.phone} />
        <TextField label={t('field.email')} name="email" type="email" defaultValue={initial?.email ?? ''} error={error?.fields.email} />
      </div>
      {initial && <p className="hint">{t('customers.contactChange')}</p>}
      <div className="cols">
        <SelectField label={t('field.preferredLanguage')} name="language" defaultValue={initial?.language ?? ''}>
          <option value="">{t('common.unknown')}</option>
          {LANGUAGES.map((l) => (
            <option key={l} value={l}>
              {LANGUAGE_NAMES[l]}
            </option>
          ))}
        </SelectField>
        <SelectField key={catalog.data ? 'ready' : 'loading'} label={t('field.preferredStaff')} name="staff" defaultValue={initial?.preferredStaffId ?? ''}>
          <option value="">{t('common.none')}</option>
          {catalog.data?.staff
            .filter((s) => s.active || s.id === initial?.preferredStaffId)
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
        </SelectField>
      </div>
      <fieldset>
        <legend>{t('field.birthday')}</legend>
        <div className="birthday">
          <TextField label={t('field.day')} name="birthDay" type="number" min={1} max={31} defaultValue={initial?.birthday ? Number(initial.birthday.slice(3)) : ''} error={error?.fields.birthday} />
          <SelectField label={t('field.month')} name="birthMonth" defaultValue={initial?.birthday?.slice(0, 2) ?? ''}>
            <option value="">{t('common.none')}</option>
            {MONTHS.map((m) => (
              <option key={m} value={m}>
                {new Intl.DateTimeFormat(LOCALES[language], { month: 'long', timeZone: 'UTC' }).format(new Date(`2024-${m}-15T00:00:00Z`))}
              </option>
            ))}
          </SelectField>
        </div>
        <p className="hint">{t('customers.birthdayHint')}</p>
      </fieldset>
      <TextField label={t('field.tags')} name="tags" defaultValue={initial?.tags.join(', ')} hint={t('customers.tagsHint')} />
      <TextArea label={t('field.notes')} name="notes" defaultValue={initial?.notes} maxLength={2000} hint={t('customers.notesHint')} />
      {duplicates ? (
        <Notice
          tone="warn"
          action={
            <Button variant="secondary" busy={busy} onClick={() => last && onSubmit({ ...last, allowDuplicate: true })}>
              {t('customers.saveAnyway')}
            </Button>
          }
        >
          {t('customers.duplicate')}{' '}
          {duplicates.map((d) => (
            <Link key={d.id} to={`/customers/${d.id}`}>
              {d.name}
            </Link>
          ))}
        </Notice>
      ) : (
        <ErrorNotice error={error} />
      )}
      <div className="actions">
        <Button type="submit" busy={busy}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  )
}

export function NewCustomerPage() {
  const { t } = useI18n()
  const navigate = useNavigate()
  const { busy, error, run } = useAction()
  return (
    <>
      <PageHead title={t('customers.add')} back={{ to: '/customers', label: t('nav.customers') }} />
      <CustomerForm
        busy={busy}
        error={error}
        onSubmit={(c) =>
          void run(async () => {
            const { id } = await api.post<{ id: string }>('/customers', c)
            await navigate(`/customers/${id}`)
          })
        }
      />
    </>
  )
}

export function EditCustomerPage() {
  const { id = '' } = useParams()
  const { t } = useI18n()
  const navigate = useNavigate()
  const detail = useApi<CustomerDetail>(`/customers/${id}`)
  const { busy, error, run } = useAction()
  return (
    <>
      <PageHead title={t('customers.edit')} back={{ to: `/customers/${id}`, label: t('common.back') }} />
      <Load {...detail}>
        {(d) => (
          <CustomerForm
            initial={d.customer}
            busy={busy}
            error={error}
            onSubmit={(c) =>
              void run(async () => {
                await api.put(`/customers/${id}`, c)
                await navigate(`/customers/${id}`)
              })
            }
          />
        )}
      </Load>
    </>
  )
}

type Appointment = CustomerDetail['appointments'][number]

export function CustomerPage() {
  const { id = '' } = useParams()
  const { t, tx, date, dateTime, language } = useI18n()
  const { business, can, has } = useBusiness()
  const navigate = useNavigate()
  const detail = useApi<CustomerDetail>(`/customers/${id}`)
  const catalog = useApi<Catalog>('/business/catalog')
  const [dialog, setDialog] = useState<null | { type: 'appointment'; appointment?: Appointment } | { type: 'consent'; channel: Channel; purpose: Purpose; action: 'granted' | 'withdrawn' } | { type: 'erase' }>(null)
  const erase = useAction()
  const tz = business.timezone
  return (
    <Load {...detail}>
      {(d) => {
        const c = d.customer
        const consent = (channel: Channel, purpose: Purpose) => d.consents.find((x) => x.channel === channel && x.purpose === purpose)?.status
        return (
          <>
            <PageHead title={`${c.firstName} ${c.lastName}`.trim()} back={{ to: '/customers', label: t('nav.customers') }}>
              <ButtonLink to={`/customers/${id}/edit`} variant="secondary">
                {t('common.edit')}
              </ButtonLink>
              <Button onClick={() => setDialog({ type: 'appointment' })}>{t('visits.add')}</Button>
            </PageHead>
            <div className="split">
              <div className="stack-lg">
                <Card title={t('customers.retention')} action={<StatusBadge status={c.retention.status} />}>
                  <p>
                    <Explanation retention={c.retention} services={catalog.data?.services} />
                  </p>
                </Card>
                <Card title={t('visits.title')}>
                  {d.appointments.length === 0 ? (
                    <p className="hint">{t('visits.none')}</p>
                  ) : (
                    <ul className="rows">
                      {d.appointments.map((a) => (
                        <li key={a.id}>
                          <span>
                            <strong>{a.serviceName ?? t('visits.noService')}</strong>
                            <small>
                              {dateTime(a.startAt, tz)}
                              {a.staffName && ` · ${a.staffName}`}
                            </small>
                          </span>
                          <span className="list-side">
                            <Badge tone={a.status === 'completed' ? 'good' : a.status === 'no_show' ? 'bad' : 'neutral'}>{t(`appointment.${a.status}`)}</Badge>
                            <button type="button" className="link" onClick={() => setDialog({ type: 'appointment', appointment: a })}>
                              {t('common.edit')}
                            </button>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
                <Card title={t('messages.title')}>
                  {d.messages.length === 0 ? (
                    <p className="hint">{t('messages.none')}</p>
                  ) : (
                    <ul className="rows">
                      {d.messages.map((m) => (
                        <li key={m.id}>
                          <span>
                            <strong>{m.subject || t(`kind.${m.kind}`)}</strong>
                            <small>
                              {date(m.createdAt, tz)} · {t(`channel.${m.channel}`)}
                            </small>
                          </span>
                          <span>
                            <MessageStatus status={m.status} reason={m.reason} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </div>
              <div className="stack-lg">
                {has('loyalty') && <CustomerLoyalty key={c.id} customerId={id} />}
                <Card title={t('customers.details')}>
                  <dl className="facts">
                    <div>
                      <dt>{t('field.phone')}</dt>
                      <dd>{c.phone ?? '–'}</dd>
                    </div>
                    <div>
                      <dt>{t('field.email')}</dt>
                      <dd>{c.email ?? '–'}</dd>
                    </div>
                    <div>
                      <dt>{t('field.preferredLanguage')}</dt>
                      <dd>{c.language ? LANGUAGE_NAMES[c.language] : t('common.unknown')}</dd>
                    </div>
                    <div>
                      <dt>{t('field.preferredStaff')}</dt>
                      <dd>{catalog.data?.staff.find((s) => s.id === c.preferredStaffId)?.name ?? '–'}</dd>
                    </div>
                    {c.birthday && (
                      <div>
                        <dt>{t('field.birthday')}</dt>
                        <dd>{new Intl.DateTimeFormat(LOCALES[language], { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`2024-${c.birthday}T00:00:00Z`))}</dd>
                      </div>
                    )}
                    {c.tags.length > 0 && (
                      <div>
                        <dt>{t('field.tags')}</dt>
                        <dd className="actions">
                          {c.tags.map((x) => (
                            <Badge key={x}>{x}</Badge>
                          ))}
                        </dd>
                      </div>
                    )}
                    {c.notes && (
                      <div>
                        <dt>{t('field.notes')}</dt>
                        <dd className="pre">{c.notes}</dd>
                      </div>
                    )}
                  </dl>
                </Card>
                <Card title={t('consent.title')}>
                  {d.consentRequest && <Notice tone="warn">{t('consent.waiting', { date: date(d.consentRequest.expiresAt, tz) })}</Notice>}
                  {PURPOSES.map((purpose) => (
                    <div key={purpose}>
                      <h3>{t(`purpose.${purpose}`)}</h3>
                      <ul className="rows">
                        {CHANNELS.map((channel) => {
                          const state = consent(channel, purpose)
                          return (
                            <li key={channel}>
                              <span>
                                {t(`channel.${channel}`)}
                                <small>{t(state === 'granted' ? 'consent.granted' : state === 'withdrawn' ? 'consent.withdrawn' : purpose === 'marketing' ? 'consent.none' : 'consent.default')}</small>
                              </span>
                              <button
                                type="button"
                                className="link"
                                aria-label={`${t(state === 'granted' || (purpose === 'transactional' && !state) ? 'consent.withdraw' : 'consent.record')}: ${t(`purpose.${purpose}`)}, ${t(`channel.${channel}`)}`}
                                onClick={() => setDialog({ type: 'consent', channel, purpose, action: state === 'granted' || (purpose === 'transactional' && !state) ? 'withdrawn' : 'granted' })}
                              >
                                {t(state === 'granted' || (purpose === 'transactional' && !state) ? 'consent.withdraw' : 'consent.record')}
                              </button>
                            </li>
                          )
                        })}
                      </ul>
                    </div>
                  ))}
                  {d.consentEvents.length > 0 && (
                    <details>
                      <summary>{t('consent.history')}</summary>
                      <ul className="rows">
                        {d.consentEvents.map((e, i) => (
                          <li key={i}>
                            <span>
                              {t(`consent.${e.action}`)} · {t(`channel.${e.channel}`)} · {t(`purpose.${e.purpose}`)}
                              <small>
                                {dateTime(e.createdAt, tz)} · {tx(`consentSource.${e.source}`)} · {tx(`evidence.${e.evidence}`, e.evidence)}
                                {e.confirmedAt && ` · ${t('consent.confirmed')}`}
                              </small>
                            </span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </Card>
                {d.feedback.length > 0 && (
                  <Card title={t('feedback.title')}>
                    <ul className="rows">
                      {d.feedback.map((f, i) => (
                        <li key={i}>
                          <span>
                            <strong>{f.rating}/5</strong> {f.comment}
                            <small>{date(f.createdAt, tz)}</small>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </Card>
                )}
                {(can('customers.export') || can('customers.delete')) && (
                  <Card title={t('privacy.title')}>
                    <div className="actions">
                      <a className="btn btn-secondary" href={`/api/customers/${id}/export`} download>
                        {t('privacy.export')}
                      </a>
                      <Button variant="danger" onClick={() => setDialog({ type: 'erase' })}>
                        {t('privacy.erase')}
                      </Button>
                    </div>
                  </Card>
                )}
              </div>
            </div>
            {dialog?.type === 'appointment' && (
              <AppointmentDialog
                customerId={id}
                appointment={dialog.appointment}
                catalog={catalog.data}
                onClose={() => setDialog(null)}
                onSaved={() => {
                  setDialog(null)
                  detail.reload()
                }}
              />
            )}
            {dialog?.type === 'consent' && (
              <ConsentDialog
                customerId={id}
                {...dialog}
                onClose={() => setDialog(null)}
                onSaved={() => {
                  setDialog(null)
                  detail.reload()
                }}
              />
            )}
            {dialog?.type === 'erase' && (
              <Confirm
                title={t('privacy.eraseTitle', { name: `${c.firstName} ${c.lastName}`.trim() })}
                body={t('privacy.eraseBody')}
                confirm={t('privacy.erase')}
                danger
                busy={erase.busy}
                error={erase.error}
                onClose={() => setDialog(null)}
                onConfirm={() =>
                  void erase.run(async () => {
                    await api.delete(`/customers/${id}`)
                    await navigate('/customers')
                  })
                }
              />
            )}
          </>
        )
      }}
    </Load>
  )
}

function AppointmentDialog({ customerId, appointment: a, catalog, onClose, onSaved }: { customerId: string; appointment?: Appointment; catalog?: Catalog; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n()
  const { business } = useBusiness()
  const { busy, error, run } = useAction()
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
    const body = { serviceId: f.service || null, staffId: f.staff || null, startAt: parseDateTime(f.start!, business.timezone), status: f.status as AppointmentStatus }
    void run(() => (a ? api.put(`/customers/${customerId}/appointments/${a.id}`, body) : api.post(`/customers/${customerId}/appointments`, body))).then((ok) => ok && onSaved())
  }
  return (
    <Dialog title={t(a ? 'visits.edit' : 'visits.add')} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <TextField label={t('visits.when')} name="start" type="datetime-local" defaultValue={toLocalInput(a?.startAt ?? new Date().toISOString(), business.timezone)} hint={business.timezone} error={error?.fields.startAt} required />
        <SelectField label={t('field.status')} name="status" defaultValue={a?.status ?? 'completed'}>
          {APPOINTMENT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`appointment.${s}`)}
            </option>
          ))}
        </SelectField>
        <SelectField label={t('field.service')} name="service" defaultValue={a?.serviceId ?? ''}>
          <option value="">{t('common.none')}</option>
          {catalog?.services
            .filter((s) => s.active || s.id === a?.serviceId)
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
        </SelectField>
        {(catalog?.staff.length ?? 0) > 0 && (
          <SelectField label={t('field.staff')} name="staff" defaultValue={a?.staffId ?? ''}>
            <option value="">{t('common.none')}</option>
            {catalog?.staff
              .filter((s) => s.active || s.id === a?.staffId)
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
            {t('common.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function ConsentDialog({ customerId, channel, purpose, action, onClose, onSaved }: { customerId: string; channel: Channel; purpose: Purpose; action: 'granted' | 'withdrawn'; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n()
  const { busy, error, run } = useAction()
  return (
    <Dialog title={`${t(action === 'granted' ? 'consent.record' : 'consent.withdraw')}: ${t(`channel.${channel}`)}`} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          const evidence = new FormData(e.currentTarget).get('evidence')
          void run(() => api.post(`/customers/${customerId}/consents`, { channel, purpose, action, evidence })).then((ok) => ok && onSaved())
        }}
      >
        <p>{t(action === 'granted' ? 'consent.recordBody' : 'consent.withdrawBody')}</p>
        {action === 'granted' && purpose === 'marketing' && channel === 'email' && <p className="hint">{t('consent.recordEmail')}</p>}
        <TextField label={t('consent.evidence')} name="evidence" placeholder={t(action === 'granted' ? 'consent.evidenceExample' : 'consent.withdrawExample')} minLength={3} maxLength={500} required />
        <ErrorNotice error={error} />
        <div className="actions end">
          <Button variant="secondary" onClick={onClose}>
            {t('common.back')}
          </Button>
          <Button type="submit" busy={busy}>
            {t(action === 'granted' ? 'consent.record' : 'consent.withdraw')}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

// --- Import ---

const EXAMPLES = {
  customers: 'first_name,last_name,email,phone,language,tags,email_marketing_consent,consent_source\nAnna,Example,anna@example.com,0612345678,nl,vip|gel,yes,Paper form 2026\n',
  appointments: 'appointment_id,customer_email,customer_phone,service,staff,start,status\nA-1,anna@example.com,,Haircut,,2026-01-15 14:30,completed\n',
}

export function ImportPage() {
  const { t, dateTime } = useI18n()
  const { business } = useBusiness()
  const navigate = useNavigate()
  const history = useApi<{ imports: ImportSummary[] }>('/customers/imports')
  const { busy, error, run } = useAction()
  const [kind, setKind] = useState<'customers' | 'appointments'>('customers')
  const missing = error?.code === 'csv_missing_column' ? (error.details as { anyOf: string[] }).anyOf.join(' / ') : null
  return (
    <>
      <PageHead title={t('import.title')} back={{ to: '/customers', label: t('nav.customers') }} />
      <div className="stack-lg">
        <form
          className="card stack"
          onSubmit={(e) => {
            e.preventDefault()
            const file = new FormData(e.currentTarget).get('file') as File
            void run(async () => {
              const { id } = await api.post<{ id: string }>('/customers/imports', { kind, filename: file.name, csv: await file.text() })
              await navigate(`/customers/import/${id}`)
            })
          }}
        >
          <SelectField label={t('import.kind')} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="customers">{t('import.customers')}</option>
            <option value="appointments">{t('import.appointments')}</option>
          </SelectField>
          <TextField label={t('import.file')} name="file" type="file" accept=".csv,text/csv" hint={t('import.limits')} required />
          <details>
            <summary>{t('import.format')}</summary>
            <p className="hint">{t(kind === 'customers' ? 'import.customersHelp' : 'import.appointmentsHelp')}</p>
            <pre className="code">{EXAMPLES[kind]}</pre>
          </details>
          {missing ? <Notice tone="bad">{t('import.missing', { columns: missing })}</Notice> : <ErrorNotice error={error} />}
          <div className="actions">
            <Button type="submit" busy={busy}>
              {t('import.check')}
            </Button>
          </div>
        </form>
        <Card title={t('import.history')}>
          <Load {...history}>
            {(h) =>
              h.imports.length === 0 ? (
                <p className="hint">{t('import.none')}</p>
              ) : (
                <ul className="rows">
                  {h.imports.map((i) => (
                    <li key={i.id}>
                      <span>
                        <Link to={`/customers/import/${i.id}`}>{i.filename}</Link>
                        <small>
                          {dateTime(i.createdAt, business.timezone)} · {t(i.kind === 'customers' ? 'import.customers' : 'import.appointments')}
                        </small>
                      </span>
                      <Badge tone={i.status === 'committed' ? 'good' : 'neutral'}>{t(`importStatus.${i.status}`)}</Badge>
                    </li>
                  ))}
                </ul>
              )
            }
          </Load>
        </Card>
      </div>
    </>
  )
}

export function ImportDetailPage() {
  const { id = '' } = useParams()
  const { t, tx } = useI18n()
  const detail = useApi<ImportDetail>(`/customers/imports/${id}`)
  const { busy, error, run } = useAction()
  const [strategy, setStrategy] = useState<'skip' | 'update'>('skip')
  const [confirming, setConfirming] = useState(false)
  const act = (fn: () => Promise<unknown>) =>
    void run(async () => {
      await fn()
      detail.reload()
    }).then(() => setConfirming(false))
  return (
    <>
      <PageHead title={t('import.title')} back={{ to: '/customers/import', label: t('import.history') }} />
      <Load {...detail}>
        {({ import: i, rows }) => {
          const n = (k: string) => i.counts[k] ?? 0
          return (
            <div className="stack-lg">
              <Card title={i.filename} action={<Badge tone={i.status === 'committed' ? 'good' : 'neutral'}>{t(`importStatus.${i.status}`)}</Badge>}>
                {i.status === 'previewed' ? (
                  <div className="stack">
                    <p>{t('import.preview', { new: n('new'), duplicate: n('duplicate'), invalid: n('invalid') })}</p>
                    {n('duplicate') > 0 && (
                      <SelectField label={t('import.duplicates')} value={strategy} onChange={(e) => setStrategy(e.target.value as typeof strategy)} hint={i.kind === 'customers' && t('import.updateHint')}>
                        <option value="skip">{t('import.skip')}</option>
                        <option value="update">{t('import.update')}</option>
                      </SelectField>
                    )}
                    <div className="actions">
                      <Button busy={busy} disabled={n('new') + (strategy === 'update' ? n('duplicate') : 0) === 0} onClick={() => act(() => api.post(`/customers/imports/${id}/commit`, { duplicateStrategy: strategy }))}>
                        {t('import.commit')}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="stack">
                    <p>{t('import.done', { created: n('created'), updated: n('updated'), skipped: n('skipped') })}</p>
                    {i.status === 'rolled_back' && <p>{t('import.rolledBack', { removed: n('removed'), restored: n('restored'), kept: n('kept') })}</p>}
                    {i.status === 'committed' && (
                      <div className="actions">
                        <Button variant="danger" onClick={() => setConfirming(true)}>
                          {t('import.rollback')}
                        </Button>
                      </div>
                    )}
                  </div>
                )}
                <ErrorNotice error={error} />
              </Card>
              <Card title={t('import.rows')}>
                <ul className="rows">
                  {rows.map((r) => (
                    <li key={r.row}>
                      <span>
                        {t('import.row', { n: r.row })} {r.label}
                        {r.errors.length > 0 && <small>{r.errors.map((e) => tx(`field.${e}`, e)).join(', ')}</small>}
                      </span>
                      <Badge tone={r.outcome === 'invalid' ? 'bad' : r.outcome === 'duplicate' ? 'warn' : 'good'}>{t(`outcome.${r.outcome}`)}</Badge>
                    </li>
                  ))}
                </ul>
              </Card>
            </div>
          )
        }}
      </Load>
      {confirming && (
        <Confirm title={t('import.rollback')} body={t('import.rollbackBody')} confirm={t('import.rollback')} danger busy={busy} error={error} onClose={() => setConfirming(false)} onConfirm={() => act(() => api.post(`/customers/imports/${id}/rollback`))} />
      )}
    </>
  )
}
