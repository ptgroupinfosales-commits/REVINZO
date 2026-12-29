import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { CARE_KINDS, isPerCustomer, type Channel, type Language } from '../../shared/constants'
import { noRules } from '../../shared/domain/segment-defaults'
import type { SegmentRules } from '../../shared/domain/segments'
import type { MessageKey } from '../../shared/i18n'
import { DEFAULT_CARE } from '../../shared/presets'
import { GrowthTabs } from '../components/GrowthTabs'
import { ChannelSelect, ContentEditor, Explanation, CountedAt, FreshnessNotice, RulesEditor } from '../components/shared'
import { Badge, Button, ButtonLink, Card, Confirm, Empty, ErrorNotice, Load, Notice, PageHead, SelectField, TextArea, TextField } from '../components/ui'
import { api } from '../lib/api'
import { useAction, useApi } from '../lib/hooks'
import { LANGUAGE_NAMES, useI18n } from '../lib/i18n'
import { useBusiness } from '../lib/session'
import type { CareRule, Catalog, FeedbackList, Recommendations, Segment } from '../lib/types'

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
                          <small>{i.channels.length ? i.channels.map((c) => t(`channel.${c}`)).join(', ') : t('growth.askConsent')}</small>
                        </span>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
              <CountedAt at={d.countedAt} />
            </div>
          )
        }}
      </Load>
    </>
  )
}

/** Starting points for the most common questions. They only fill in the form; every rule stays visible and can be changed. */
const EXAMPLES: [MessageKey, Partial<SegmentRules>][] = [
  ['segments.regulars', { minVisits: 5, lastVisitWithinDays: 90 }],
  ['segments.oneVisit', { minVisits: 1, maxVisits: 1, excludeBooked: true }],
  ['segments.formerRegulars', { minVisits: 3, retention: ['inactive'] }],
  ['segments.pointSavers', { minPoints: 50 }],
]

export function SegmentsPage() {
  const { t } = useI18n()
  const data = useApi<{ segments: Segment[] }>('/growth/segments')
  const [rules, setRules] = useState(noRules)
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
              setRules(noRules())
              data.reload()
            })
          }}
        >
          <h2>{t('segments.new')}</h2>
          <div className="stack">
            <p className="hint">{t('segments.examples')}</p>
            <div className="actions">
              {EXAMPLES.map(([key, example]) => (
                <button
                  key={key}
                  type="button"
                  className="pill"
                  onClick={() => {
                    setName(t(key))
                    setRules({ ...noRules(), ...example })
                  }}
                >
                  {t(key)}
                </button>
              ))}
            </div>
          </div>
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
  const when = (r: CareRule) => (isPerCustomer(r.kind) ? t(r.kind === 'birthday' ? 'care.whenBirthday' : r.kind === 'win_back' ? 'care.whenInactive' : 'care.whenDue') : t(r.kind === 'pre_service' ? 'care.before' : 'care.after', { n: r.offsetHours }))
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
        {rule.kind !== 'birthday' && <SelectField label={t('field.service')} value={draft.serviceId ?? ''} onChange={(e) => setDraft({ ...draft, serviceId: e.target.value || null })}>
          <option value="">{t('care.allServices')}</option>
          {catalog?.services.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </SelectField>}
        {!isPerCustomer(rule.kind) && (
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
  const { t, number } = useI18n()
  const data = useApi<FeedbackList>('/care/feedback')
  return (
    <>
      <PageHead title={t('nav.growth')} />
      <GrowthTabs current="feedback" />
      <Load {...data}>
        {(d) => {
          if (d.feedback.length === 0) return <Empty>{t('feedback.none')}</Empty>
          const total = d.ratings.reduce((n, r) => n + r.n, 0)
          return (
            <div className="stack-lg">
              {total > 0 && (
                <Card title={t('feedback.average', { days: d.days })}>
                  <p className="big">
                    <strong>{number(d.ratings.reduce((n, r) => n + r.rating * r.n, 0) / total, 1)}</strong> {t('feedback.outOf', { n: total })}
                  </p>
                  <ul className="ratings">
                    {[5, 4, 3, 2, 1].map((rating) => {
                      const n = d.ratings.find((r) => r.rating === rating)?.n ?? 0
                      return (
                        <li key={rating}>
                          <span>{rating}/5</span>
                          <span className="track" aria-hidden="true">
                            {n > 0 && <span style={{ width: `${(n / total) * 100}%` }} />}
                          </span>
                          <strong>{n}</strong>
                        </li>
                      )
                    })}
                  </ul>
                </Card>
              )}
              <Card>
                <ul className="rows">
                  {d.feedback.map((f) => (
                    <FeedbackRow key={f.id} f={f} team={d.team} onSaved={data.reload} />
                  ))}
                </ul>
              </Card>
            </div>
          )
        }}
      </Load>
    </>
  )
}

function FeedbackRow({ f, team, onSaved }: { f: FeedbackList['feedback'][number]; team: FeedbackList['team']; onSaved: () => void }) {
  const { t, tx, date } = useI18n()
  const { business } = useBusiness()
  const { busy, error, run } = useAction()
  const [editing, setEditing] = useState(false)
  const save = (change: { assignedTo?: string | null; note?: string; handled?: boolean }) =>
    void run(() => api.put(`/care/feedback/${f.id}`, { assignedTo: f.assignedTo, note: f.note, handled: f.handledAt !== null, ...change })).then((ok) => {
      if (!ok) return
      setEditing(false)
      onSaved()
    })
  const [answering, setAnswering] = useState(false)
  const answered = f.answer !== null && !['failed', 'skipped', 'cancelled'].includes(f.answer.status)
  const responsible = team.find((m) => m.id === f.assignedTo)
  return (
    <li className="top">
      <span>
        <Link to={`/customers/${f.customerId}`}>{f.customerName}</Link>
        <span>{f.comment}</span>
        <small>
          {date(f.createdAt, business.timezone)}
          {responsible && ` · ${t('feedback.assignedTo', { name: responsible.name })}`}
        </small>
        {f.answer && (
          <small className="pre">
            {t('feedback.answerShown', { answer: f.answer.body })}
            <br />
            {t(`channel.${f.answer.channel}`)} · {tx(`message.${f.answer.status}`, f.answer.status)}
            {f.answer.reason && ` · ${tx(`reason.${f.answer.reason}`, t('reason.other'))}`}
          </small>
        )}
        {f.note && !editing && <small className="pre">{t('feedback.noteShown', { note: f.note })}</small>}
      </span>
      <span className="list-side">
        <Badge tone={f.rating <= 3 ? 'bad' : 'good'}>{f.rating}/5</Badge>
        {f.handledAt && <small>{t('feedback.handled')}</small>}
      </span>
      {editing ? (
        <form
          className="stack row-form"
          onSubmit={(e) => {
            e.preventDefault()
            const x = new FormData(e.currentTarget)
            save({ assignedTo: String(x.get('assigned')) || null, note: String(x.get('note')) })
          }}
        >
          <SelectField label={t('feedback.responsible')} name="assigned" defaultValue={responsible?.id ?? ''}>
            <option value="">{t('common.none')}</option>
            {team.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </SelectField>
          <TextArea label={t('feedback.note')} name="note" defaultValue={f.note} maxLength={1000} hint={t('feedback.noteHint')} />
          <ErrorNotice error={error} />
          <div className="actions">
            <Button type="submit" busy={busy}>
              {t('common.save')}
            </Button>
            <Button variant="secondary" onClick={() => setEditing(false)}>
              {t('common.back')}
            </Button>
          </div>
        </form>
      ) : answering ? (
        <AnswerForm
          id={f.id}
          onClose={() => setAnswering(false)}
          onSent={() => {
            setAnswering(false)
            onSaved()
          }}
        />
      ) : (
        <div className="actions row-form">
          {!answered && (
            <Button variant="secondary" onClick={() => setAnswering(true)}>
              {t('feedback.answer')}
            </Button>
          )}
          <Button variant="secondary" busy={busy} onClick={() => save({ handled: f.handledAt === null })}>
            {t(f.handledAt ? 'feedback.reopen' : 'feedback.markHandled')}
          </Button>
          <Button variant="quiet" onClick={() => setEditing(true)}>
            {t('feedback.followUp')}
          </Button>
          <ErrorNotice error={error} />
        </div>
      )}
    </li>
  )
}

function AnswerForm({ id, onClose, onSent }: { id: string; onClose: () => void; onSent: () => void }) {
  const { t, tx } = useI18n()
  const { busy, error, run } = useAction()
  const data = useApi<{ language: Language; draft: string; channels: { channel: Channel; block: string | null }[] }>(`/care/feedback/${id}/answer`)
  return (
    <div className="row-form">
      <Load {...data}>
        {(d) => {
          const usable = d.channels.filter((c) => c.block === null)
          if (usable.length === 0) {
            return (
              <div className="stack">
                <Notice tone="warn">{t('error.cannot_contact')}</Notice>
                <ul className="facts-list">
                  {d.channels.map((c) => (
                    <li key={c.channel}>
                      {t(`channel.${c.channel}`)}: {tx(`reason.${c.block}`, t('reason.other'))}
                    </li>
                  ))}
                </ul>
                <div className="actions">
                  <Button variant="secondary" onClick={onClose}>
                    {t('common.back')}
                  </Button>
                </div>
              </div>
            )
          }
          return (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault()
                const x = new FormData(e.currentTarget)
                void run(() => api.post(`/care/feedback/${id}/answer`, { channel: x.get('channel'), text: x.get('text') })).then((ok) => ok && onSent())
              }}
            >
              <SelectField label={t('field.channel')} name="channel">
                {usable.map((c) => (
                  <option key={c.channel} value={c.channel}>
                    {t(`channel.${c.channel}`)}
                  </option>
                ))}
              </SelectField>
              <TextArea label={t('feedback.answerText')} name="text" defaultValue={d.draft} rows={8} maxLength={2000} hint={t('feedback.answerHint', { language: LANGUAGE_NAMES[d.language] })} required />
              <ErrorNotice error={error} />
              <div className="actions">
                <Button type="submit" busy={busy}>
                  {t('feedback.sendAnswer')}
                </Button>
                <Button variant="secondary" onClick={onClose}>
                  {t('common.back')}
                </Button>
              </div>
            </form>
          )
        }}
      </Load>
    </div>
  )
}
