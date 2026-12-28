import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { CARE_KINDS } from '../../shared/constants'
import { segmentRulesSchema } from '../../shared/domain/segments'
import { DEFAULT_CARE } from '../../shared/presets'
import { ChannelSelect, ContentEditor, Explanation, FreshnessNotice, RulesEditor, StatusBadge } from '../components/shared'
import { Badge, Button, ButtonLink, Card, Confirm, Empty, ErrorNotice, Load, Notice, PageHead, SelectField, Tabs, TextField } from '../components/ui'
import { api } from '../lib/api'
import { useAction, useApi } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { useBusiness } from '../lib/session'
import type { CareRule, Catalog, Recommendations, Segment } from '../lib/types'

function GrowthTabs({ current }: { current: string }) {
  const { t } = useI18n()
  const { can, has } = useBusiness()
  return (
    <Tabs
      current={current}
      items={[
        { key: 'contact', to: '/growth', label: t('growth.contact') },
        { key: 'segments', to: '/growth/segments', label: t('growth.segments') },
        ...(can('care.read') && has('care') ? [{ key: 'care', to: '/growth/care', label: t('growth.care') }] : []),
        ...(can('feedback.manage') && has('feedback') ? [{ key: 'feedback', to: '/growth/feedback', label: t('feedback.title') }] : []),
      ]}
    />
  )
}

export function GrowthPage() {
  const { t } = useI18n()
  const [params, setParams] = useSearchParams()
  const show = params.get('show') === 'inactive' ? 'inactive' : 'due'
  const data = useApi<Recommendations>('/growth/recommendations')
  const catalog = useApi<Catalog>('/business/catalog')
  return (
    <>
      <PageHead title={t('nav.growth')} />
      <GrowthTabs current="contact" />
      <Load {...data}>
        {(d) => {
          const items = d.items.filter((i) => i.retention.status === show)
          const reachable = items.filter((i) => i.channels.length > 0).length
          return (
            <div className="stack-lg">
              <FreshnessNotice freshness={d.freshness} />
              <div className="actions" role="group" aria-label={t('field.status')}>
                {(['due', 'inactive'] as const).map((s) => (
                  <button key={s} type="button" className="pill" aria-pressed={show === s} onClick={() => setParams(s === 'due' ? {} : { show: s })}>
                    {t(`status.${s}`)} ({d.items.filter((i) => i.retention.status === s).length})
                  </button>
                ))}
              </div>
              {items.length === 0 ? (
                <Empty>{t(show === 'due' ? 'growth.noneDue' : 'growth.noneInactive')}</Empty>
              ) : (
                <Card
                  title={t('growth.reachable', { n: reachable, total: items.length })}
                  action={d.actionable && reachable > 0 && <ButtonLink to={`/campaigns/new?audience=${show}`}>{t('growth.createCampaign')}</ButtonLink>}
                >
                  <p className="hint">{t('growth.rulesNote')}</p>
                  <ul className="rows">
                    {items.map((i) => (
                      <li key={i.customer.id} className="top">
                        <span>
                          <Link to={`/customers/${i.customer.id}`}>
                            {i.customer.firstName} {i.customer.lastName}
                          </Link>
                          <small>
                            <Explanation retention={i.retention} services={catalog.data?.services} />
                          </small>
                        </span>
                        <span className="list-side">
                          <StatusBadge status={i.retention.status} />
                          <small>{i.channels.length ? i.channels.map((c) => t(`channel.${c}`)).join(', ') : t('growth.askConsent')}</small>
                        </span>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
            </div>
          )
        }}
      </Load>
    </>
  )
}

export function SegmentsPage() {
  const { t } = useI18n()
  const data = useApi<{ segments: Segment[] }>('/growth/segments')
  const [rules, setRules] = useState(() => segmentRulesSchema.parse({}))
  const [name, setName] = useState('')
  const { busy, error, run } = useAction()
  return (
    <>
      <PageHead title={t('nav.growth')} />
      <GrowthTabs current="segments" />
      <div className="stack-lg">
        <Load {...data}>
          {(d) =>
            d.segments.length === 0 ? (
              <Empty>{t('segments.none')}</Empty>
            ) : (
              <Card>
                <ul className="rows">
                  {d.segments.map((s) => (
                    <li key={s.id}>
                      <span>
                        <strong>{s.name}</strong>
                        <small>{t('customers.count', { n: s.count })}</small>
                      </span>
                      <span className="actions">
                        <ButtonLink to={`/campaigns/new?segment=${s.id}`} variant="secondary">
                          {t('growth.createCampaign')}
                        </ButtonLink>
                        <Button
                          variant="quiet"
                          busy={busy}
                          aria-label={`${t('common.delete')}: ${s.name}`}
                          onClick={() =>
                            void run(async () => {
                              await api.delete(`/growth/segments/${s.id}`)
                              data.reload()
                            })
                          }
                        >
                          {t('common.delete')}
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
            )
          }
        </Load>
        <form
          className="card stack"
          onSubmit={(e) => {
            e.preventDefault()
            void run(async () => {
              await api.post('/growth/segments', { name, rules })
              setName('')
              setRules(segmentRulesSchema.parse({}))
              data.reload()
            })
          }}
        >
          <h2>{t('segments.new')}</h2>
          <TextField label={t('field.name')} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required />
          <RulesEditor rules={rules} onChange={setRules} />
          <ErrorNotice error={error} />
          <div className="actions">
            <Button type="submit" busy={busy}>
              {t('common.save')}
            </Button>
          </div>
        </form>
      </div>
    </>
  )
}

export function CarePage() {
  const { t } = useI18n()
  const { can } = useBusiness()
  const data = useApi<{ rules: CareRule[] }>('/care/rules')
  const catalog = useApi<Catalog>('/business/catalog')
  const [editing, setEditing] = useState<string | null>(null)
  const [enabling, setEnabling] = useState<{ rule: CareRule; matchingNow: number | null } | null>(null)
  const { busy, error, run } = useAction()
  const act = (fn: () => Promise<unknown>) =>
    void run(async () => {
      await fn()
      data.reload()
    }).then((ok) => ok && setEnabling(null))
  const when = (r: CareRule) => (r.kind === 'rebook_reminder' ? t('care.whenDue') : t(r.kind === 'pre_service' ? 'care.before' : 'care.after', { n: r.offsetHours }))
  return (
    <>
      <PageHead title={t('nav.growth')} />
      <GrowthTabs current="care" />
      <div className="stack-lg">
        <p>{t('care.intro')}</p>
        {!enabling && <ErrorNotice error={error} />}
        <Load {...data}>
          {(d) => (
            <>
              {d.rules.map((r) => (
                <Card key={r.id} title={t(`kind.${r.kind}`)} action={<Badge tone={r.enabled ? 'good' : 'neutral'}>{t(r.enabled ? 'care.on' : 'care.off')}</Badge>}>
                  <p className="hint">
                    {when(r)} · {t(`channel.${r.channel}`)} · {catalog.data?.services.find((s) => s.id === r.serviceId)?.name ?? t('care.allServices')} · {t(r.purpose === 'marketing' ? 'care.needsConsent' : 'care.service')}
                  </p>
                  {editing === r.id ? (
                    <CareEditor
                      rule={r}
                      catalog={catalog.data}
                      onDone={() => {
                        setEditing(null)
                        data.reload()
                      }}
                    />
                  ) : (
                    <div className="actions">
                      {!r.enabled && can('care.approve') && (
                        <Button
                          busy={busy}
                          onClick={() => void run(async () => setEnabling({ rule: r, matchingNow: (await api.get<{ matchingNow: number | null }>(`/care/rules/${r.id}/preview`)).matchingNow }))}
                        >
                          {t('care.enable')}
                        </Button>
                      )}
                      {r.enabled && (
                        <Button variant="secondary" busy={busy} onClick={() => act(() => api.post(`/care/rules/${r.id}/disable`))}>
                          {t('care.disable')}
                        </Button>
                      )}
                      <Button variant="secondary" onClick={() => setEditing(r.id)}>
                        {t('common.edit')}
                      </Button>
                      {!r.enabled && (
                        <Button variant="quiet" busy={busy} onClick={() => act(() => api.delete(`/care/rules/${r.id}`))}>
                          {t('common.delete')}
                        </Button>
                      )}
                    </div>
                  )}
                </Card>
              ))}
              <div>
                <SelectField
                  label={t('care.add')}
                  value=""
                  onChange={(e) => {
                    const kind = e.target.value as CareRule['kind']
                    act(() => api.post('/care/rules', { kind, serviceId: null, channel: 'email', ...DEFAULT_CARE[kind] }))
                  }}
                >
                  <option value="">{t('common.choose')}</option>
                  {CARE_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {t(`kind.${k}`)}
                    </option>
                  ))}
                </SelectField>
              </div>
            </>
          )}
        </Load>
      </div>
      {enabling && (
        <Confirm
          title={`${t('care.enable')}: ${t(`kind.${enabling.rule.kind}`)}`}
          body={
            <div className="stack">
              <p>{t('care.enableBody')}</p>
              {enabling.matchingNow !== null && <Notice tone="warn">{t('care.matchingNow', { n: enabling.matchingNow })}</Notice>}
              <p className="message">{Object.values(enabling.rule.content)[0]?.body}</p>
            </div>
          }
          confirm={t('care.enable')}
          busy={busy}
          error={error}
          onClose={() => setEnabling(null)}
          onConfirm={() => act(() => api.post(`/care/rules/${enabling.rule.id}/enable`))}
        />
      )}
    </>
  )
}

function CareEditor({ rule, catalog, onDone }: { rule: CareRule; catalog?: Catalog; onDone: () => void }) {
  const { t } = useI18n()
  const [draft, setDraft] = useState(rule)
  const { busy, error, run } = useAction()
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        void run(() => api.put(`/care/rules/${rule.id}`, draft)).then((ok) => ok && onDone())
      }}
    >
      {rule.enabled && <Notice tone="warn">{t('care.editDisables')}</Notice>}
      <div className="cols">
        <ChannelSelect value={draft.channel} onChange={(channel) => setDraft({ ...draft, channel })} />
        <SelectField label={t('field.service')} value={draft.serviceId ?? ''} onChange={(e) => setDraft({ ...draft, serviceId: e.target.value || null })}>
          <option value="">{t('care.allServices')}</option>
          {catalog?.services.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </SelectField>
        {rule.kind !== 'rebook_reminder' && (
          <TextField label={t(rule.kind === 'pre_service' ? 'care.hoursBefore' : 'care.hoursAfter')} type="number" min={0} max={720} value={draft.offsetHours} onChange={(e) => setDraft({ ...draft, offsetHours: Number(e.target.value) })} required />
        )}
      </div>
      <ContentEditor content={draft.content} channel={draft.channel} onChange={(content) => setDraft({ ...draft, content })} />
      <ErrorNotice error={error} />
      <div className="actions">
        <Button type="submit" busy={busy}>
          {t('common.save')}
        </Button>
        <Button variant="secondary" onClick={onDone}>
          {t('common.back')}
        </Button>
      </div>
    </form>
  )
}

export function FeedbackListPage() {
  const { t, date } = useI18n()
  const { business } = useBusiness()
  const data = useApi<{ feedback: { id: string; rating: number; comment: string; handledAt: string | null; createdAt: string; customerId: string; customerName: string }[] }>('/care/feedback')
  const { busy, run } = useAction()
  return (
    <>
      <PageHead title={t('nav.growth')} />
      <GrowthTabs current="feedback" />
      <Load {...data}>
        {(d) =>
          d.feedback.length === 0 ? (
            <Empty>{t('feedback.none')}</Empty>
          ) : (
            <Card>
              <ul className="rows">
                {d.feedback.map((f) => (
                  <li key={f.id} className="top">
                    <span>
                      <Link to={`/customers/${f.customerId}`}>{f.customerName}</Link>
                      <span>{f.comment}</span>
                      <small>{date(f.createdAt, business.timezone)}</small>
                    </span>
                    <span className="list-side">
                      <Badge tone={f.rating <= 3 ? 'bad' : 'good'}>{f.rating}/5</Badge>
                      {f.handledAt ? (
                        <small>{t('feedback.handled')}</small>
                      ) : (
                        <Button
                          variant="secondary"
                          busy={busy}
                          onClick={() =>
                            void run(async () => {
                              await api.post(`/care/feedback/${f.id}/handled`)
                              data.reload()
                            })
                          }
                        >
                          {t('feedback.markHandled')}
                        </Button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )
        }
      </Load>
    </>
  )
}
